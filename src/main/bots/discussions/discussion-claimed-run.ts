// Hands a claimed run of a discussion to what it is: one bot's turn, or the report on how it stands.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type {
  BotTurnCallbacks,
  TurnItemState
} from '../shared-groups/shared-group-bot-runner-types'
import type { DiscussionRun } from './discussion-ports'
import { runDiscussionReport } from './discussion-report'
import { runDiscussionTurn } from './discussion-turn'

/** A report only tells the chat about a discussion, whose own item is kept elsewhere. */
const NO_ITEM: TurnItemState = {
  getItemUid: () => null,
  ensureItemUid: () => Promise.resolve(null)
}

export function isDiscussionRun({ frozen_identity: identity }: ClaimedAgentRunSnapshot): boolean {
  return Boolean(identity.discussion_report ?? identity.discussion)
}

export async function runClaimedDiscussion({
  callbacksFor,
  ...run
}: Omit<DiscussionRun, 'discussion' | 'port' | 'callbacks'> & {
  callbacksFor: (itemState?: TurnItemState) => BotTurnCallbacks
}): Promise<void> {
  const port = run.deps.discussions
  if (!port) {
    throw new Error('Bot discussions are unavailable on this computer.')
  }
  const { discussion, discussion_report: report } = run.claimed.frozen_identity
  if (report) {
    await runDiscussionReport({ ...run, report, port, callbacks: callbacksFor(NO_ITEM) })
  } else if (discussion) {
    await runDiscussionTurn({ ...run, discussion, port, callbacks: callbacksFor() })
  }
}
