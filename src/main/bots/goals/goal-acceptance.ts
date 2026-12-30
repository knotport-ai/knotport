// What every yes to a proposal is held to, wherever it is given: a card, a briefing, a plan, Up next, or the
// item that asks. One that is not met takes nothing: the proposal still waits, and its owner reads why.
import { BotFailureError } from '../../../shared/bots/bot-failure-copy'
import { isOpenBotItemStatus } from '../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { cannotStart, executorIdOf } from './goal-executor'
import type { OpenItems } from './goal-open-item'
import { readOpenItems } from './goal-open-work'
import { isOpenProposal, type StoredGoalProposal } from './goal-proposal-row'
import type { ItemVersions } from './goal-proposal-targets'

export type GoalAcceptance = { openItems: OpenItems; itemVersions: ItemVersions }

/** What the write that takes these yeses needs to know, or why they can't be taken. The bots are read last,
 *  right before that write; what changes after it is caught again where the work is started. */
export async function acceptanceOf(
  runtime: KnotportRuntimeService,
  /** The ones said yes to. */
  accepted: readonly StoredGoalProposal[],
  /** The ones shown beside them, which end with them. */
  covered: readonly StoredGoalProposal[] = []
): Promise<GoalAcceptance | BotFailureError> {
  const waiting = accepted.filter(isOpenProposal)
  const itemVersions = await versionsOf(runtime, [...waiting, ...covered])
  const moved = await movedCarrier(runtime, waiting)
  const openItems = await readOpenItems(runtime)
  const bots = runtime.bots.list()
  const refusal =
    waiting.map((proposal) => cannotStart(proposal, bots)).find((why) => why !== null) ?? moved
  return (
    refusal ??
    (openItems ? { openItems, itemVersions } : new BotFailureError('proposalItemsUnread'))
  )
}

/** How the items that carry these stand. */
export const versionsOf = async (
  runtime: KnotportRuntimeService,
  proposals: readonly Pick<StoredGoalProposal, 'itemUid'>[]
): Promise<ItemVersions> => {
  const uids = proposals.flatMap(({ itemUid }) => itemUid ?? [])
  return uids.length === 0 ? {} : runtime.botItems.store().untouchedVersions(uids)
}

/** An item that asks belongs to the bot that would start on it. One handed on since is that other bot's. */
async function movedCarrier(
  runtime: KnotportRuntimeService,
  proposals: readonly StoredGoalProposal[]
): Promise<BotFailureError | null> {
  for (const proposal of proposals) {
    const item = proposal.itemUid ? await runtime.botItems.store().get(proposal.itemUid) : null
    if (item && isOpenBotItemStatus(item.status) && item.ownerBotId !== executorIdOf(proposal)) {
      return new BotFailureError('proposalItemMoved')
    }
  }
  return null
}
