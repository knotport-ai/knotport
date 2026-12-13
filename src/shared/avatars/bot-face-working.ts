import type { BotRowStatus } from '../bots/bot-row-status'
import type { BotWorkspaceLiveCounts } from '../bots/bot-sidebar-workspaces'

/** A bot works while a chat of its replies or a worker of its runs; only a working bot's face may move.
 *  One that needs you waits on someone else, so it stays still. The row's live statuses stand in for
 *  the chat tree's own working predicate. */
export function botFaceWorking(
  home: BotRowStatus | null,
  workers: BotWorkspaceLiveCounts | null
): boolean {
  return home === 'working' || (workers?.working ?? 0) > 0
}
