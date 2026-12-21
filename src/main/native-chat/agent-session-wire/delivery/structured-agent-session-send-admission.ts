import { switchPermission } from '../operations/structured-agent-session-switch-permission'
import { botFailoverReservation } from '../../../providers/failover/bot-failover-reservation'
import { botTurnCommand } from '../../../../shared/bots/bot-turn-intent'
import { readAgentSessionExecutionOptions } from '../../../../shared/agent-session/options/protocol/agent-session-execution-options'
import {
  captureCodexSubmissionEffort,
  codexSubmissionEffortForDispatch,
  withoutCodexEffort
} from '../../../../shared/agent-session/lifecycle/records/agent-session-codex-efforts'
import type { AgentSessionSendResult } from '../../../../shared/agent-session/agent-session-wire'
import {
  USER_MESSAGE_SOURCE,
  AGENT_MESSAGE_SOURCE
} from '../../../../shared/agent-session/journal/agent-session-message-source'
import { agentSessionSendBodyFingerprint } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { copyJournalCurrentWorkAuthority } from '../../agent-session-journal/journal-observer-read'
import type { JournalSendAdmissionResult } from '../../agent-session-journal/journal-send-admission'
import { captureHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import {
  type TurnOutcome,
  agentSessionAdmissionWriteRefusal
} from '../operations/structured-agent-session-turns'
import { captureStructuredExecutionOptions } from '../options/structured-agent-session-execution-options'
import { filterSupportedSwitchOptions } from '../operations/structured-agent-session-provider-handoff'
import { refuse } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { queuedPermissionCeiling } from '../options/structured-agent-session-queued-permission'
import { structuredAgentSessionImmediatePermission } from '../options/structured-agent-session-launch-permission'
import type { StructuredSendAdmissionParams, SendContext } from './structured-send-admission-types'
export {
  type StructuredSendAdmissionParams,
  type StructuredSendHostParams
} from './structured-send-admission-types'

/** Capture only live host authority; the writer decides and persists queue or immediate admission. */
export async function admitStructuredAgentSessionSend(
  context: StructuredAgentSessionMutationContext,
  ctx: SendContext,
  params: StructuredSendAdmissionParams,
  queueOnly?: false
): Promise<TurnOutcome<AgentSessionSendResult>>

export async function admitStructuredAgentSessionSend(
  context: StructuredAgentSessionMutationContext,
  ctx: SendContext,
  params: StructuredSendAdmissionParams,
  queueOnly: true
): Promise<TurnOutcome<AgentSessionSendResult> | null>

export async function admitStructuredAgentSessionSend(
  context: StructuredAgentSessionMutationContext,
  ctx: SendContext,
  params: StructuredSendAdmissionParams,
  queueOnly = false
): Promise<TurnOutcome<AgentSessionSendResult> | null> {
  const record = context.deps.store.getRecord?.(ctx.sessionId)
  const pendingSwitch = record?.pendingProviderSwitch
  let targetSelection = params.targetSelection
  if (
    targetSelection &&
    targetSelection.agent !== record?.provider &&
    !(context.deps.isProviderSwitchReleased?.() ?? isAgentSessionProviderSwitchReleased())
  ) {
    ctx.logger.warn('dropping send target selection while provider switching is disabled', {
      scope: 'send-target-selection',
      sessionId: ctx.sessionId,
      agent: targetSelection.agent
    })
    targetSelection = undefined
  }
  // A steer belongs to the child already running this turn; retain the draft selection for the
  // next normal send but never route the steer through a different agent.
  if (
    targetSelection &&
    !params.botChat &&
    !params.ownerBotId &&
    params.delivery !== 'queue-if-active' &&
    (await ctx.currentWork?.())?.working() === true
  ) {
    targetSelection = undefined
  }
  // Refused now, with a reason the composer words, rather than as a card that can never send.
  const approvalRefusal =
    targetSelection && record && targetSelection.agent !== record.provider
      ? switchPermission(
          context.deps,
          record,
          targetSelection.agent,
          undefined,
          targetSelection.permissionMode
        ).refusal
      : undefined
  if (approvalRefusal) {
    return {
      ok: false as const,
      refusal: refuse(
        'agent_session_operation_invalid',
        { reason: 'pickDropsApprovals' },
        approvalRefusal
      )
    }
  }
  const staleOptionsAgent = Boolean(
    params.optionsAgent && record && params.optionsAgent !== record.provider
  )
  const staleSwitchFence = Boolean(
    record?.providerSwitchedAtFence !== undefined &&
    params.envelope.expectedRuntimeFence !== undefined &&
    params.envelope.expectedRuntimeFence !== null &&
    params.envelope.expectedRuntimeFence < record.providerSwitchedAtFence
  )
  // The card keeps the options it was composed with, as before picks, so turning switching off
  // runs it unchanged. A pick carries its own, kept for its agent; empty means none of the outgoing.
  if (targetSelection && (targetSelection.options || targetSelection.agent !== record?.provider)) {
    const filtered =
      filterSupportedSwitchOptions(ctx.agents, targetSelection.agent, targetSelection.options) ?? {}
    const sameCodex = record?.provider === 'codex' && targetSelection.agent === 'codex'
    targetSelection = {
      ...targetSelection,
      options: sameCodex
        ? (captureCodexSubmissionEffort(
            record,
            readAgentSessionExecutionOptions(filtered) ?? undefined
          ) ?? {})
        : filtered
    }
  }
  // Never bake the outgoing harness's model/effort onto a send composed for a previous or pending harness.
  const captured =
    pendingSwitch || staleOptionsAgent || staleSwitchFence
      ? { options: undefined }
      : captureStructuredExecutionOptions(ctx, params.options, params.selection)
  if ('refusal' in captured) {
    return { ok: false as const, refusal: captured.refusal }
  }
  const fromPerson = params.userSend === true || params.personsMessage === true
  const source = fromPerson
    ? USER_MESSAGE_SOURCE
    : params.body.from
      ? AGENT_MESSAGE_SOURCE
      : undefined
  const options = record
    ? captureCodexSubmissionEffort(record, captured.options)
    : ctx.agent === 'codex' && captured.options
      ? withoutCodexEffort(captured.options)
      : captured.options
  // A discarded effort is not proof that the requested setting matches the active turn.
  const requestedEffort = params.options?.effort ?? params.selection?.effort
  const unprovedEffort =
    record?.provider === 'codex' &&
    requestedEffort &&
    codexSubmissionEffortForDispatch(record, options, false)?.effort !== requestedEffort
  const {
    fileAttachments: _requestedFiles,
    queuedPermissionCeiling: _untrustedCeiling,
    automationTaint: _untrustedTaint,
    botTurnLimit: _untrustedLimit,
    ...content
  } = params.body
  const message: StructuredSendAdmissionParams['body'] = content
  if (!params.userSend && (params.turnLimit || params.automationTaint)) {
    message.botTurnLimit = params.automationTaint ? 'ask' : params.turnLimit
    if (params.automationTaint) {
      message.automationTaint = params.automationTaint
    }
  }
  const ceiling = queuedPermissionCeiling(
    record
      ? structuredAgentSessionImmediatePermission(context.deps, record, 'submission')
      : undefined,
    params.targetSelection?.permissionMode
  )
  const body = ceiling ? { ...message, queuedPermissionCeiling: ceiling } : message
  const failover = botFailoverReservation(ctx.sessionId)
  let refused: { error: unknown } | undefined
  try {
    const commit = await ctx.journal.write(
      {
        kind: 'send-admission',
        ...(failover &&
        (params.ownerBotId === failover.ownerBotId ||
          (!params.userSend && params.envelope.clientOperationId === failover.operationId))
          ? { failover }
          : {}),
        input: {
          ...(params.ownerBotId
            ? { ownerBotId: params.ownerBotId }
            : params.botChat
              ? { botIdleOnly: true as const }
              : {}),
          clientMessageId: params.envelope.clientOperationId,
          body,
          payloadFingerprint: agentSessionSendBodyFingerprint(ctx.sessionId, params.body),
          fence: ctx.fence,
          handoverRecorded: true,
          origin: params.userSend ? 'client' : 'host',
          ...(params.usageLimitContinuation
            ? { usageLimitContinuation: params.usageLimitContinuation }
            : {}),
          ...(source ? { source } : {}),
          options,
          ...(targetSelection ? { targetSelection } : {})
        },
        ...(params.ownerBotId &&
        params.botTurnEpoch &&
        params.steerIntoTurnItemId &&
        !pendingSwitch &&
        !params.targetSelection &&
        ((!staleOptionsAgent && !staleSwitchFence) ||
          failover?.failedTurn === params.steerIntoTurnItemId) &&
        !unprovedEffort &&
        !botTurnCommand(params.body)
          ? { steerIntoTurnItemId: params.steerIntoTurnItemId }
          : {}),
        ...(params.ownerBotId && params.botTurnEpoch ? { expectedEpoch: params.botTurnEpoch } : {}),
        fromPerson,
        fromAgent: !fromPerson && params.body.from !== undefined,
        // Never steer a message meant for a newly selected harness into the old harness's running turn.
        deliveryMode:
          params.botChat ||
          params.ownerBotId ||
          pendingSwitch ||
          targetSelection ||
          params.delivery === 'queue-if-active'
            ? 'queue'
            : 'steer',
        ...(queueOnly ? { queueOnly: true } : {}),
        ...(params.usageLimitContinuationOfTurnItemId !== undefined
          ? { continuationOfTurnItemId: params.usageLimitContinuationOfTurnItemId }
          : params.failedTurnContinuationOfTurnItemId !== undefined
            ? {
                continuationOfTurnItemId: params.failedTurnContinuationOfTurnItemId,
                continuationMode: 'failed-turn' as const
              }
            : {}),
        ...(params.expectedContinuationLaunch
          ? { expectedContinuationLaunch: params.expectedContinuationLaunch }
          : {}),
        ...(params.expectedEpoch !== undefined ? { expectedEpoch: params.expectedEpoch } : {})
      },
      () => {
        try {
          params.admitting?.()
        } catch (error) {
          refused = { error }
          throw error
        }
        return {
          facts: {
            send: copyJournalCurrentWorkAuthority(
              captureHostStructuredAgentSessionWork(
                { store: context.deps.store, sessions: context.sessions },
                ctx.sessionId,
                ctx.journal
              )
            )
          },
          custody: (sender) =>
            context.deps.queuedAgentMessageOwed?.(ctx.sessionId, sender) ?? 'owed',
          ...(ctx.operationReceipt ? { receipt: ctx.operationReceipt } : {})
        }
      }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this named command returns its admission result.
    const result = commit.value as JournalSendAdmissionResult
    if (result.kind === 'immediate') {
      if (!queueOnly) {
        throw new Error('send admission did not accept the message')
      }
      return null
    }
    if (result.kind === 'refused') {
      return { ok: false as const, refusal: result.refusal }
    }
    if (result.kind !== 'admitted') {
      throw new Error('send admission left mail custody unanswered')
    }
    return { ok: true as const, value: result.value }
  } catch (error) {
    if (refused) {
      throw refused.error
    }
    return agentSessionAdmissionWriteRefusal(ctx, error)
  }
}

/** Commands share the queue decision, then execute their own immediate operation. */
export function maybeQueueStructuredAgentSessionSend(
  context: StructuredAgentSessionMutationContext,
  ctx: SendContext,
  params: StructuredSendAdmissionParams
) {
  return admitStructuredAgentSessionSend(context, ctx, params, true)
}
