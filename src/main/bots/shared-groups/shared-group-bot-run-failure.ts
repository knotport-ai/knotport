// What a run that could not finish leaves behind: a failed run on the server, a word to the bot's owner,
// a sentence in the chat where the server takes one, and its Bot Item and delegation closed.
import {
  BOT_REPLY_PUBLISH_FAILED,
  type ClaimedAgentRunSnapshot
} from '../../../shared/conversations/agent-run-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import { buildThreadMessageMetadata } from '../../../shared/conversations/message-thread'
import { formatSanitizedBotFailureReply } from './non-owner-confinement-enforcement'
import { failRunDelegation } from './shared-group-bot-delegation-lifecycle'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import type {
  ActiveClaimedRunHandle,
  BotTurnFailureNotice,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import { BotReplyWithheldError } from './shared-group-bot-reply-publication'
import { deterministicRunReplyMessageId } from './shared-group-bot-turn-prompt'
import { runFailureCodeOf } from './shared-turn-failure'

/** Settles the run as failed; false when the server did not take it. */
export async function completeFailedRun(
  deps: SharedGroupBotRunnerDeps,
  claimed: ClaimedAgentRunSnapshot,
  error: unknown,
  replyPublishFailed: boolean
): Promise<boolean> {
  const result = await deps
    .withAuth((auth) =>
      deps.api.completeAgentRun(auth, {
        runId: claimed.run_id,
        leaseToken: claimed.lease_token,
        outcome: 'failed',
        failureCode: replyPublishFailed ? BOT_REPLY_PUBLISH_FAILED : runFailureCodeOf(error)
      })
    )
    .catch(() => null)
  const settled = result?.status === 'ok'
  if (replyPublishFailed && !settled) {
    deps.onReplyPublishFailed?.(claimed)
  }
  return settled
}

/** Tells the owner alone why; true once they have it. */
export async function tellOwnerOfFailure(
  deps: SharedGroupBotRunnerDeps,
  active: ActiveClaimedRunHandle,
  claimed: ClaimedAgentRunSnapshot,
  error: unknown
): Promise<boolean> {
  const notice: BotTurnFailureNotice = {
    botId: claimed.bot_id,
    conversationId: claimed.conversation_id,
    ...(active.conversation
      ? {
          conversationKind: active.conversation.kind,
          conversationTitle: active.conversation.title
        }
      : {}),
    error
  }
  try {
    return (await deps.onTurnFailed?.(notice)) === true
  } catch (noticeError) {
    deps.onError?.(noticeError)
    return false
  }
}

/** The run is settled by now, so the message carries no lease: a reply sent on one would record the
 *  run as answered. A server that takes only leased replies refuses it, and the chat shows the failed
 *  run instead. */
async function postFailureReply(
  deps: SharedGroupBotRunnerDeps,
  active: ActiveClaimedRunHandle,
  claimed: ClaimedAgentRunSnapshot,
  body: string
): Promise<boolean> {
  const metadata: Record<string, unknown> = {
    answers_message_id: claimed.trigger_message_id,
    error: true
  }
  return deps
    .withAuth((auth) =>
      deps.api.sendBotReply(auth, {
        conversationId: claimed.conversation_id,
        clientMessageId: deterministicRunReplyMessageId(claimed.run_id),
        senderBotId: claimed.bot_id,
        body,
        metadata: active.triggerThread
          ? buildThreadMessageMetadata(active.triggerThread, metadata)
          : metadata
      })
    )
    .then(({ status }) => status === 'ok')
    .catch(() => false)
}

export async function settleClaimedRunFailure(args: {
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot | null
  botId: BotId
  error: unknown
  replyPublishFailed?: boolean
}): Promise<void> {
  const { deps, projector, active, claimed, botId, error, replyPublishFailed = false } = args
  if (claimed && !active.canceled) {
    // The owner may read why; anyone else reads only that no reply came, and the owner is told.
    const isOwnerRequest =
      active.policy?.isOwnerRequest ??
      (claimed.frozen_identity.requester_account_id === claimed.frozen_identity.owner_account_id &&
        claimed.frozen_identity.is_owner_request === true)
    const settled = await completeFailedRun(deps, claimed, error, replyPublishFailed)
    if (claimed.trigger_kind !== 'join_in') {
      // Why a finished reply was kept back says what the owner shares, so the chat is told nothing.
      const withheld = error instanceof BotReplyWithheldError
      const ownerNotified =
        withheld || !isOwnerRequest ? await tellOwnerOfFailure(deps, active, claimed, error) : false
      const posted =
        settled &&
        !replyPublishFailed &&
        !withheld &&
        (await postFailureReply(
          deps,
          active,
          claimed,
          formatSanitizedBotFailureReply(
            error,
            isOwnerRequest ? 'owner' : ownerNotified ? 'member' : 'member-owner-unaware'
          )
        ))
      if (isOwnerRequest && !posted && !replyPublishFailed && !withheld) {
        await tellOwnerOfFailure(deps, active, claimed, error)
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
    await failRunDelegation(
      deps,
      claimed.delegation_id,
      formatSanitizedBotFailureReply(error, 'member-owner-unaware')
    )
  }
}
