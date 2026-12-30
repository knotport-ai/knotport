// An owner may answer a proposal on the item that carries it. What they did there is read back once,
// so the proposal, the item and what was learned agree whichever one they used. A yes was held to what
// every yes is before it got there (bots-items-proposal-yes.ts), so here it is only read.
import { isOpenBotItemStatus } from '../../../shared/bots/bot-items'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { BotItemEventRecord, BotItemRecord } from '../bot-items-schema'
import type { GoalFeedbackActor } from './goal-feedback'
import { declineProposalItem, goalResponseOfReply, linkStartedCarrier } from './goal-proposal-item'
import { settleSuggestionOfProposal } from './goal-suggestion-mirror'

/** The newest ones, which hold what its owner did last however long the item is. */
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
  // A yes that could not start is on it too, and answered nothing.
  const byOwner = events.filter((event) => event.actor.kind === 'owner' && !event.data.held)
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
    // A briefing may take the proposal while its item is read: what was read then changes nothing.
    const itemUid = item.uid
    const withdraw = () =>
      runtime.goals.resolveProposal(proposal.id, 'withdrawn', Date.now(), itemUid)
    if (proposal.state === 'accepted' && item.status === 'done') {
      await runtime.goals.completeProposal(proposal.id)
      changed.add(proposal.botId)
      continue
    }
    if (proposal.state !== 'presented') {
      continue
    }
    changed.add(proposal.botId)
    const answer = answerOnItem(item, await items.eventsBefore(item.uid, 0, EVENTS_READ))
    if (!answer) {
      if (!isOpenBotItemStatus(item.status)) {
        await withdraw()
      }
      continue
    }
    const { response, actor } = answer
    const starts = response === 'accept' && isOpenBotItemStatus(item.status)
    const outcome = await runtime.goals.respond(
      proposal.botId,
      proposal.id,
      response,
      actor,
      false,
      Date.now(),
      { itemUid, started: true }
    )
    if (outcome.ok && 'handled' in outcome) {
      continue
    }
    if (outcome.ok) {
      settleSuggestionOfProposal(runtime, proposal, response)
      if (starts) {
        await linkStartedCarrier(runtime, item, proposal)
        await runtime.goals.itemStarted(proposal.id)
      }
    } else {
      // Its goal ended, so the answer is only about the item.
      await withdraw()
    }
    if (response === 'not_now' || response === 'less_like_this') {
      await declineProposalItem(runtime, proposal)
    }
  }
  return changed
}
