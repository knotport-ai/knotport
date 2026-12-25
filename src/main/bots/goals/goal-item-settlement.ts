// An owner may answer a proposal on the item that carries it. What they did there is read back once,
// so the proposal, the item and what was learned agree whichever one they used.
import { isOpenBotItemStatus } from '../../../shared/bots/bot-items'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { BotItemEventRecord, BotItemRecord } from '../bot-items-schema'
import { closeProposalItem, goalResponseOfReply } from './goal-proposal-item'
import type { GoalFeedbackActor } from './goal-feedback'
import { settleSuggestionOfProposal } from './goal-suggestion-mirror'

const EVENTS_READ = 200

type ItemEvent = Pick<BotItemEventRecord, 'kind' | 'actor' | 'data'>
export type GoalItemAnswer = { response: GoalProposalResponse; actor: GoalFeedbackActor }

/** An owner's event names the paired device it came from; one made on this computer names none. */
const answeredBy = (event: ItemEvent, response: GoalProposalResponse): GoalItemAnswer => ({
  response,
  actor: {
    kind: 'owner',
    device: event.actor.kind === 'owner' && event.actor.device ? 'phone' : 'desktop'
  }
})

/** What the item says the owner answered, and where; null while it still asks, when its bot ended
 *  it, or when the owner only wrote to the bot about it. */
export function answerOnItem(
  item: Pick<BotItemRecord, 'status'>,
  events: readonly ItemEvent[]
): GoalItemAnswer | null {
  if (item.status === 'needs_you') {
    return null
  }
  const byOwner = events.filter((event) => event.actor.kind === 'owner')
  const moved = byOwner.findLast((event) => event.kind === 'status')
  if (moved && (moved.data.cause === 'dismissed' || moved.data.to === 'canceled')) {
    return answeredBy(moved, 'not_now')
  }
  // Words are written first and then move the item on, so the move says yes only without any.
  const said = byOwner.findLast((event) => event.kind === 'commented')
  if (said) {
    const response = goalResponseOfReply(typeof said.data.text === 'string' ? said.data.text : '')
    return response && answeredBy(said, response)
  }
  return moved && (moved.data.to === 'working' || moved.data.to === 'done')
    ? answeredBy(moved, 'accept')
    : null
}

/** Returns the bots whose goals now read differently: a proposal settled, or its item moved on. */
export async function settleProposalsOfItems(
  runtime: KnotportRuntimeService,
  itemUids: readonly string[]
): Promise<Set<string>> {
  const changed = new Set<string>()
  const items = runtime.botItems.store()
  for (const proposal of await runtime.goals.proposalsOfItems(itemUids)) {
    const item = proposal.itemUid ? await items.get(proposal.itemUid) : null
    if (!item) {
      continue
    }
    if (proposal.state === 'accepted' && item.status === 'done') {
      await runtime.goals.completeProposal(proposal.id)
      changed.add(proposal.botId)
      continue
    }
    if (proposal.state !== 'presented') {
      continue
    }
    changed.add(proposal.botId)
    const answer = answerOnItem(item, await items.events(item.uid, 0, EVENTS_READ))
    if (!answer) {
      if (!isOpenBotItemStatus(item.status)) {
        await runtime.goals.resolveProposal(proposal.id, 'withdrawn')
      }
      continue
    }
    const { response, actor } = answer
    const outcome = await runtime.goals.respond(proposal.botId, proposal.id, response, actor, false)
    if (outcome.ok && !('handled' in outcome)) {
      settleSuggestionOfProposal(runtime, proposal, response)
      if (response === 'not_now' || response === 'less_like_this') {
        await closeProposalItem(runtime, proposal, 'declined')
      }
    }
  }
  return changed
}
