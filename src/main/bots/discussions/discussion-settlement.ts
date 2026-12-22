// How a discussion's run ends. A run ending is not the discussion ending: the server hands the turn on or
// pauses, so the shared delegation and its Bot Item stay open unless the owner declined or it concluded.
import {
  BOT_REPLY_PUBLISH_FAILED,
  type ClaimedAgentRunSnapshot
} from '../../../shared/conversations/agent-run-wire'
import {
  declineRunDelegation,
  runDelegationMutation
} from '../shared-groups/shared-group-bot-delegation-lifecycle'
import type {
  ActiveClaimedRunHandle,
  SharedGroupBotRunnerDeps
} from '../shared-groups/shared-group-bot-runner-types'
import type { DiscussionRun } from './discussion-ports'

const DECLINED_REASON = "This Bot's owner declined the discussion."

/** The turn that carried the conclusion is already sent; this closes the discussion on it. */
export function concludeDiscussion(run: DiscussionRun, resultText: string): Promise<void> {
  return runDelegationMutation(
    () => run.port.conclude({ delegationId: run.discussion.delegation_id, resultText }),
    run.deps.onError
  )
}

export async function settleQuietDiscussionRun({
  claimed,
  deps
}: Pick<DiscussionRun, 'claimed' | 'deps'>): Promise<void> {
  await deps.withAuth((auth) =>
    deps.api.completeAgentRun(auth, {
      runId: claimed.run_id,
      leaseToken: claimed.lease_token,
      outcome: 'quiet'
    })
  )
}

/** The owner said no before the bot ran: the discussion ends without a turn of its own in the chat. */
export async function settleDeclinedDiscussionRun(run: DiscussionRun): Promise<void> {
  const { active, claimed, deps, projector } = run
  if (projector && active.itemUid) {
    await projector.cancelItem({
      itemUid: active.itemUid,
      botId: claimed.bot_id,
      sessionId: run.sessionId,
      reason: 'Declined by owner',
      policy: run.policy
    })
  }
  await declineRunDelegation(deps, run.discussion.delegation_id, DECLINED_REASON)
  // Declining ends the delegation's runs on the server, so this one is usually settled already.
  await settleQuietDiscussionRun(run).catch(() => undefined)
}

/** Nothing about the failure is posted: the server marks the discussion stalled, the owner reads why. */
export async function settleFailedDiscussionRun(args: {
  deps: SharedGroupBotRunnerDeps
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot
  error: unknown
  replyPublishFailed: boolean
}): Promise<void> {
  const { deps, active, claimed, error, replyPublishFailed } = args
  if (active.canceled) {
    return
  }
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
