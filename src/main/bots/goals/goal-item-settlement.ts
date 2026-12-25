// An owner may answer a proposal on the item that carries it. What they did there is read back once,
// so the proposal, the item and what was learned agree whichever one they used.
import { isOpenBotItemStatus } from '../../../shared/bots/bot-items'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { BotItemEventRecord, BotItemRecord } from '../bot-items-schema'
import { closeProposalItem, goalResponseOfReply } from './goal-proposal-item'
import { settleSuggestionOfProposal } from './goal-suggestion-mirror'

const EVENTS_READ = 200

/** What the item says the owner answered; null while it still asks, or when its bot ended it. */
export function responseOnItem(
  item: Pick<BotItemRecord, 'status'>,
  events: readonly Pick<BotItemEventRecord, 'kind' | 'actor' | 'data'>[]
): GoalProposalResponse | null {
  if (item.status === 'needs_you') {
    return null
  }
  const last = events.findLast(
    (event) =>
      event.actor.kind === 'owner' && (event.kind === 'commented' || event.kind === 'status')
  )
  if (!last) {
    return null
  }
  if (last.kind === 'commented') {
    return goalResponseOfReply(typeof last.data.text === 'string' ? last.data.text : '')
  }
  return last.data.cause === 'dismissed' || last.data.to === 'canceled' ? 'not_now' : 'accept'
}

/** Returns the bots whose proposals it settled. */
export async function settleProposalsOfItems(
  runtime: KnotportRuntimeService,
  itemUids: readonly string[]
): Promise<Set<string>> {
  const settled = new Set<string>()
  const items = runtime.botItems.store()
  for (const proposal of await runtime.goals.proposalsOfItems(itemUids)) {
    const item = proposal.itemUid ? await items.get(proposal.itemUid) : null
    if (!item) {
      continue
    }
    if (proposal.state === 'accepted' && item.status === 'done') {
      await runtime.goals.completeProposal(proposal.id)
      settled.add(proposal.botId)
      continue
    }
    if (proposal.state !== 'presented') {
      continue
    }
    const response = responseOnItem(item, await items.events(item.uid, 0, EVENTS_READ))
    if (!response) {
      if (!isOpenBotItemStatus(item.status)) {
        await runtime.goals.resolveProposal(proposal.id, 'withdrawn')
        settled.add(proposal.botId)
      }
      continue
    }
    const outcome = await runtime.goals.respond(
      proposal.botId,
      proposal.id,
      response,
      { kind: 'owner', device: 'desktop' },
      false
    )
    if (outcome.ok && !('handled' in outcome)) {
      settled.add(proposal.botId)
      settleSuggestionOfProposal(runtime, proposal, response)
      if (response === 'not_now' || response === 'less_like_this') {
        await closeProposalItem(runtime, proposal, 'declined')
      }
    }
  }
  return settled
}
