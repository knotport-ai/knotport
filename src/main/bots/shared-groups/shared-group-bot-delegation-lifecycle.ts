import { BOT_REPLY_PUBLISH_FAILED } from '../../../shared/conversations/agent-run-wire'
// Best-effort server delegation lifecycle settlement (accept / complete / decline) for `SharedGroupBotRunner`.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { DelegationIdSchema, type BotId } from '../../../shared/conversations/chat-view'
import { buildThreadMessageMetadata } from '../../../shared/conversations/message-thread'
import type { ChatService } from '../../people/chat/chat-service'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { formatSanitizedBotFailureReply } from './non-owner-confinement-enforcement'
import { PRE_EXEC_POLITE_DECLINE_REPLY } from './non-owner-pre-execution-gate'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { ActiveClaimedRunHandle } from './shared-group-bot-claimed-run'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import type {
  SharedGroupBotDelegationsPort,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import { deterministicRunReplyMessageId } from './shared-group-bot-turn-prompt'

const IGNORABLE_CONFLICT_CODES = new Set([
  'delegation-state-conflict',
  'DELEGATION_STATE_CONFLICT',
  'INVALID_STATE_TRANSITION',
  'DELEGATION_ALREADY_SETTLED',
  'off'
])

const IGNORABLE_CONFLICT_PATTERN =
  /delegation-state-conflict|DELEGATION_STATE_CONFLICT|already (?:accepted|completed|declined|settled|terminal)/i

function isIgnorableConflictError(error: unknown): boolean {
  if (error instanceof ChatRequestError) {
    return (
      error.statusCode === 409 ||
      (error.errorCode !== undefined && IGNORABLE_CONFLICT_CODES.has(error.errorCode))
    )
  }
  return error instanceof Error && IGNORABLE_CONFLICT_PATTERN.test(error.message)
}

function isFailedChatResult(value: unknown): value is { ok: false; error?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    (value as { ok: unknown }).ok === false
  )
}

export async function runDelegationMutation(
  call: () => Promise<unknown>,
  onError?: (error: unknown) => void
): Promise<void> {
  try {
    const result = await call()
    if (isFailedChatResult(result)) {
      const code = typeof result.error === 'string' ? result.error : ''
      if (!IGNORABLE_CONFLICT_CODES.has(code)) {
        onError?.(new Error(`Delegation mutation failed: ${code || 'unknown'}`))
      }
    }
  } catch (error) {
    if (!isIgnorableConflictError(error)) {
      onError?.(error)
    }
  }
}

export function acceptRunDelegation(
  deps: Pick<SharedGroupBotRunnerDeps, 'delegations' | 'onError'>,
  delegationId: string
): Promise<void> {
  if (!deps.delegations) {
    return Promise.resolve()
  }
  return runDelegationMutation(() => deps.delegations!.accept({ delegationId }), deps.onError)
}

export function completeRunDelegation(
  deps: Pick<SharedGroupBotRunnerDeps, 'delegations' | 'onError'>,
  delegationId: string,
  replyText: string
): Promise<void> {
  if (!deps.delegations) {
    return Promise.resolve()
  }
  const summary = replyText.trim().slice(0, 500)
  return runDelegationMutation(
    () => deps.delegations!.complete({ delegationId, summary }),
    deps.onError
  )
}

export function declineRunDelegation(
  deps: Pick<SharedGroupBotRunnerDeps, 'delegations' | 'onError'>,
  delegationId: string,
  reason: string
): Promise<void> {
  if (!deps.delegations) {
    return Promise.resolve()
  }
  const trimmed = reason.trim().slice(0, 300)
  return runDelegationMutation(
    () => deps.delegations!.decline({ delegationId, reason: trimmed }),
    deps.onError
  )
}

export function createDesktopDelegationsPort(
  delegations: ChatService['delegations'] | undefined
): SharedGroupBotDelegationsPort | undefined {
  if (!delegations) {
    return undefined
  }
  return {
    accept: ({ delegationId }) =>
      delegations.accept({ delegationId: DelegationIdSchema.parse(delegationId) }),
    complete: ({ delegationId, summary }) =>
      delegations.complete({
        delegationId: DelegationIdSchema.parse(delegationId),
        ...(summary !== undefined ? { resultText: summary } : {})
      }),
    decline: ({ delegationId, reason }) =>
      delegations.decline({
        delegationId: DelegationIdSchema.parse(delegationId),
        ...(reason !== undefined ? { reason } : {})
      })
  }
}

/** Reports a claimed run failure to chat/server, cancels any open Bot Item, and declines its delegation. */
export async function settleClaimedRunFailure(args: {
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot | null
  botId: BotId
  error: unknown
  replyPublishFailed?: boolean
}): Promise<void> {
  const { deps, projector, active, claimed, botId, error, replyPublishFailed } = args
  if (claimed && !active.canceled) {
    // The owner may read why; anyone else reads only that no reply came, and the owner is told.
    const isOwnerRequest =
      active.policy?.isOwnerRequest ??
      (claimed.frozen_identity.requester_account_id === claimed.frozen_identity.owner_account_id &&
        claimed.frozen_identity.is_owner_request === true)
    let reportedInChat = false
    if (!replyPublishFailed && claimed.trigger_kind !== 'join_in') {
      const failureReply = formatSanitizedBotFailureReply(
        error,
        isOwnerRequest ? 'owner' : 'member'
      )
      const failureBaseMetadata: Record<string, unknown> = {
        answers_message_id: claimed.trigger_message_id,
        error: true
      }
      const failureMetadata = active.triggerThread
        ? buildThreadMessageMetadata(active.triggerThread, failureBaseMetadata)
        : failureBaseMetadata
      reportedInChat = await deps
        .withAuth((auth) =>
          deps.api.sendBotReply(auth, {
            conversationId: claimed.conversation_id,
            clientMessageId: deterministicRunReplyMessageId(claimed.run_id),
            senderBotId: claimed.bot_id,
            runId: claimed.run_id,
            leaseToken: claimed.lease_token,
            body: failureReply,
            metadata: failureMetadata
          })
        )
        .then((res) => res.status !== 'off')
        .catch(() => false)
    }
    if (!isOwnerRequest && claimed.trigger_kind !== 'join_in') {
      deps.onTurnFailed?.({
        botId: claimed.bot_id,
        conversationId: claimed.conversation_id,
        ...(active.conversation
          ? {
              conversationKind: active.conversation.kind,
              conversationTitle: active.conversation.title
            }
          : {}),
        error
      })
    }
    if (!reportedInChat) {
      const result = await deps
        .withAuth((auth) =>
          deps.api.completeAgentRun(auth, {
            runId: claimed.run_id,
            leaseToken: claimed.lease_token,
            outcome: 'failed',
            failureCode: replyPublishFailed ? BOT_REPLY_PUBLISH_FAILED : 'RUNNER_ERROR'
          })
        )
        .catch(() => null)
      if (replyPublishFailed && result?.status !== 'ok') {
        deps.onReplyPublishFailed?.(claimed)
      }
    }
  }
  if (projector && active.itemUid && active.sessionId && active.policy && !active.canceled) {
    await projector
      .cancelItem({
        itemUid: active.itemUid,
        botId,
        sessionId: active.sessionId,
        reason: error instanceof Error ? error.message : 'Run failed',
        policy: active.policy
      })
      .catch(() => undefined)
  }
  if (claimed?.delegation_id && !active.canceled && !active.delegationSettled) {
    active.delegationSettled = true
    // The delegating bot's owner is another member: the reason stays with this bot's owner.
    await declineRunDelegation(
      deps,
      claimed.delegation_id,
      formatSanitizedBotFailureReply(error, 'member')
    )
  }
}

/** Cleanly settles a non-owner run declined pre-execution without ever running the Bot. */
export async function settleDeclinedPreExecutionRun(args: {
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot
  sessionId: string
  policy: ResolvedTurnToolPolicy
}): Promise<void> {
  const { deps, projector, active, claimed, sessionId, policy } = args
  if (projector && active.itemUid) {
    await projector.cancelItem({
      itemUid: active.itemUid,
      botId: claimed.bot_id,
      sessionId,
      reason: 'Declined by owner',
      policy
    })
  }
  if (claimed.delegation_id) {
    const baseMetadata: Record<string, unknown> = {
      answers_message_id: claimed.trigger_message_id,
      delegation_id: claimed.delegation_id
    }
    const metadata = active.triggerThread
      ? buildThreadMessageMetadata(active.triggerThread, baseMetadata)
      : baseMetadata
    await deps
      .withAuth((auth) =>
        deps.api.sendBotReply(auth, {
          conversationId: claimed.conversation_id,
          clientMessageId: deterministicRunReplyMessageId(claimed.run_id),
          senderBotId: claimed.bot_id,
          runId: claimed.run_id,
          leaseToken: claimed.lease_token,
          body: PRE_EXEC_POLITE_DECLINE_REPLY,
          metadata
        })
      )
      .catch(() => undefined)
    if (!active.delegationSettled) {
      active.delegationSettled = true
      await declineRunDelegation(deps, claimed.delegation_id, PRE_EXEC_POLITE_DECLINE_REPLY)
    }
    return
  }
  await deps.withAuth((auth) =>
    deps.api.completeAgentRun(auth, {
      runId: claimed.run_id,
      leaseToken: claimed.lease_token,
      outcome: 'quiet'
    })
  )
}

export async function settleQuietClaimedRun(args: {
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot
  sessionId: string
  policy: ResolvedTurnToolPolicy
}): Promise<void> {
  const { deps, projector, active, claimed, sessionId, policy } = args
  if (projector && active.itemUid) {
    await projector.cancelItem({
      itemUid: active.itemUid,
      botId: claimed.bot_id,
      sessionId,
      reason: claimed.frozen_identity.joined_in
        ? 'Quiet join-in (no reply needed)'
        : 'Quiet turn (no reply needed)',
      policy
    })
  }
  await deps.withAuth((auth) =>
    deps.api.completeAgentRun(auth, {
      runId: claimed.run_id,
      leaseToken: claimed.lease_token,
      outcome: 'quiet'
    })
  )
  if (claimed.delegation_id && !active.delegationSettled) {
    active.delegationSettled = true
    await declineRunDelegation(deps, claimed.delegation_id, 'No reply needed')
  }
}
