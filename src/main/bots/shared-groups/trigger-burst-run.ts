// What a claimed run does with the group of messages its trigger belongs to.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import { canCoalesceTrigger } from './trigger-burst-hold'

/** The group to answer as one request, or undefined to answer the trigger's own message. */
export function requestBurst(
  claimed: ClaimedAgentRunSnapshot,
  context: SharedConversationContextSnapshot,
  { mustBeSigned }: { mustBeSigned: boolean }
): SharedConversationContextSnapshot['triggerBurst'] {
  // A signature covers one message, so where signing is required the others stay quoted history.
  return canCoalesceTrigger(claimed) &&
    context.triggerSenderAccountId === claimed.frozen_identity.requester_account_id &&
    !mustBeSigned
    ? context.triggerBurst
    : undefined
}

/** Closes a run whose message another run of the same request already answers. */
export async function settleCoveredClaimedRun(
  deps: Pick<SharedGroupBotRunnerDeps, 'withAuth' | 'api'>,
  claimed: ClaimedAgentRunSnapshot
): Promise<void> {
  await deps.withAuth((auth) =>
    deps.api.completeAgentRun(auth, {
      runId: claimed.run_id,
      leaseToken: claimed.lease_token,
      outcome: 'quiet'
    })
  )
}
