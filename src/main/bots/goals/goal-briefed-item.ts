// The item of a proposal that something else shows, or that ended by itself. None asks while it waits in a
// briefing: one that asked before is closed, unless its owner turned to it, and a yes starts a new one.
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import { BotFailureError } from '../../../shared/bots/bot-failure-copy'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { dismissBotItemQuestionNotice } from '../bot-item-question-notice'
import type { BotItemOwnerActor } from '../bot-items-input'
import { GOAL_CLOSE_NOTES, keptNote } from './goal-close-notes'
import { noteOnItem } from './goal-item-note'
import { settleProposalsOfItems } from './goal-item-settlement'
import { declineProposalItem } from './goal-proposal-item'
import type { StoredGoalProposal } from './goal-proposal-row'
import { startAccepted, type GoalStarted } from './goal-started-item'
import type { GoalResponseOutcome } from './goal-store-types'
import { settleSuggestionOfProposal, suggestionCovered } from './goal-suggestion-mirror'
import type { GoalEndings } from './goal-target-store'

/** Whether a briefing may take a proposal from the item that carries it: only one that still asks and
 *  that its owner never touched. `version` is how that item stood, which closing it is held to. */
export type GoalItemMove = { may: boolean; version: number | null }

export async function itemMove(
  runtime: KnotportRuntimeService,
  { itemUid }: Pick<StoredGoalProposal, 'itemUid'>
): Promise<GoalItemMove> {
  const items = runtime.botItems.store()
  if (!itemUid || !(await items.get(itemUid))) {
    return { may: true, version: null }
  }
  const version = await items.untouchedVersion(itemUid)
  return { may: version !== null, version }
}

const retiring = new Map<string, Promise<string[]>>()

/** One at a time: an answer waits for the minute that already lets the same item go. */
function retireProposalItem(
  runtime: KnotportRuntimeService,
  { id }: Pick<StoredGoalProposal, 'id'>
): Promise<string[]> {
  const going = retiring.get(id) ?? letItemGo(runtime, id).finally(() => retiring.delete(id))
  retiring.set(id, going)
  return going
}

/** Whether its owner answered it somewhere, which settles the item that asked the same. */
const isAnswered = ({ state }: StoredGoalProposal): boolean =>
  ['accepted', 'declined', 'done'].includes(state)

/** What the item of a proposal that ended otherwise says. */
const endedNote = ({ goalStatus, state }: StoredGoalProposal): string =>
  goalStatus === 'archived'
    ? GOAL_CLOSE_NOTES.ended
    : state === 'expired'
      ? GOAL_CLOSE_NOTES.expired
      : GOAL_CLOSE_NOTES.withdrawn

/** Closes the item a briefing took a proposal from, or that asked for one Knotport ended by itself, unless
 *  its owner turned to it meanwhile: then it stays open, carries the proposal again, and what they answered
 *  there counts. The item of one that ended otherwise closes too; one its owner did anything on, and never
 *  answered elsewhere, is theirs, and stays though the goal it came from is gone. The debt is paid last, so
 *  whatever cuts this short leaves it for the next minute. Returns the bots whose goals read differently for
 *  it. */
async function letItemGo(runtime: KnotportRuntimeService, id: string): Promise<string[]> {
  const proposal = await runtime.goals.proposal(id)
  if (!proposal?.retireOwed) {
    return []
  }
  const { botId, itemUid, retiredItemUid: uid, retiredItemVersion: version, endNote } = proposal
  if (itemUid) {
    return readKeptItem(runtime, proposal, itemUid)
  }
  const items = runtime.botItems.store()
  const goes = proposal.goalStatus === 'archived'
  const note =
    proposal.state === 'presented' && !goes ? GOAL_CLOSE_NOTES.briefed : goes ? null : endNote
  const end = !uid
    ? 'gone'
    : note !== null
      ? await items.closeUntouched(uid, version, note)
      : isAnswered(proposal)
        ? await items.closeAsking(uid, endedNote(proposal))
        : await items.closeUntouched(uid, null, endedNote(proposal))
  if (uid && end === 'kept' && note === null) {
    // It carries nothing any more, so while it still asks it says that what it asks for came to an end.
    if ((await items.getStatus(uid)) === 'needs_you') {
      await noteOnItem(runtime, { id, itemUid: uid }, keptNote(endedNote(proposal)))
    }
  } else if (uid && end === 'kept') {
    // One that ended just now is closed in the next minute, as such.
    if (!(await runtime.goals.keepItem(id))) {
      return []
    }
    if (endNote) {
      await noteOnItem(runtime, { id, itemUid: uid }, keptNote(endNote))
    }
    return readKeptItem(runtime, proposal, uid)
  }
  if (uid && end === 'closed') {
    dismissBotItemQuestionNotice(uid, undefined, (notice) =>
      runtime.dismissMobileNotification?.(notice)
    )
    const closed = await items.get(uid)
    runtime.botItems.changed(closed ? [closed] : [])
  }
  await runtime.goals.itemRetired(id)
  if (endNote) {
    suggestionCovered(runtime, proposal)
  }
  return [botId]
}

/** What the owner said on the item they kept, before anything else that says the same is answered. */
async function readKeptItem(
  runtime: KnotportRuntimeService,
  { id, botId }: Pick<StoredGoalProposal, 'id' | 'botId'>,
  uid: string
): Promise<string[]> {
  const changed = await settleProposalsOfItems(runtime, [uid])
  await runtime.goals.itemRead(id)
  return [botId, ...changed]
}

/** Lets go of what still asked for proposals Knotport ended by itself, and says on the items it left alone
 *  why it would have. Returns the bots whose goals read differently for it. */
export async function letGoOfEnded(
  runtime: KnotportRuntimeService,
  { ended, kept }: GoalEndings,
  note: string = GOAL_CLOSE_NOTES.covered
): Promise<string[]> {
  for (const proposal of kept) {
    await noteOnItem(runtime, proposal, keptNote(note))
  }
  for (const proposal of ended.filter(({ itemUid }) => itemUid === null)) {
    suggestionCovered(runtime, proposal)
  }
  const ids = ended.map(({ id }) => id)
  return [
    ...new Set([...ended.map(({ botId }) => botId), ...(await settleMovingItems(runtime, ids))])
  ]
}

/** Lets the items go that still ask for these, before their owner answers them in a briefing: what they
 *  already said on one counts there, and nothing is started twice. One that can't be let go yet keeps
 *  its proposal from being answered. Returns the bots whose goals read differently for it. */
export async function settleMovingItems(
  runtime: KnotportRuntimeService,
  ids: readonly string[]
): Promise<string[]> {
  const changed = new Set<string>()
  for (const proposal of await runtime.goals.movingProposals(ids)) {
    try {
      ;(await retireProposalItem(runtime, proposal)).forEach((botId) => changed.add(botId))
    } catch (error) {
      console.warn('[goals] an item could not follow its proposal', error)
    }
  }
  return [...changed]
}

/** Brings the items file up to what briefings and their answers changed; a restart in between only
 *  leaves it for the next minute. Returns the bots whose goals now read differently. */
export async function settleOwedItems(runtime: KnotportRuntimeService): Promise<string[]> {
  const changed = new Set<string>()
  for (const proposal of await runtime.goals.owedItems()) {
    try {
      if (proposal.retireOwed) {
        ;(await retireProposalItem(runtime, proposal)).forEach((botId) => changed.add(botId))
      }
      if (proposal.startOwed) {
        changed.add(proposal.botId)
        await startTaken(runtime, proposal)
      }
    } catch (error) {
      console.warn('[goals] an item could not follow its proposal', error)
    }
  }
  return [...changed]
}

/** Starts what a yes said, in the words it was given in and as the one who gave it, however late that is.
 *  A new item that can't be made is stored, so every client can say that it did not start yet, and tried
 *  again within the minute. A yes that is not to be carried out at all is taken back, and says why. */
async function startTaken(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal,
  ...answer: [Parameters<typeof startAccepted>[2]?]
): Promise<GoalStarted | 'owed'> {
  let started: GoalStarted
  try {
    started = await startAccepted(runtime, proposal, ...answer)
  } catch (error) {
    if (error instanceof BotFailureError) {
      throw error
    }
    if (!proposal.startOwed) {
      await runtime.goals.startRefused(proposal.id)
      throw error
    }
    console.warn('[goals] an accepted proposal could not start', error)
    await runtime.goals.itemStartFailed(proposal.id)
    return 'owed'
  }
  if (started === 'covered') {
    const ended = await runtime.goals.proposal(proposal.id)
    await letGoOfEnded(runtime, { ended: ended ? [ended] : [], kept: [] })
  } else if (started === 'closed' && proposal.itemUid) {
    await settleProposalsOfItems(runtime, [proposal.itemUid])
  }
  return started
}

/** What an owner's answer changes outside the goal store, for the proposal and for the same thing other
 *  bots proposed. False when it started nothing, since something open already does it. Throws why a yes
 *  was taken back. */
export async function carryOutAnswer(
  runtime: KnotportRuntimeService,
  { proposal, also }: Pick<Extract<GoalResponseOutcome, { also: unknown }>, 'proposal' | 'also'>,
  response: GoalProposalResponse,
  by: BotItemOwnerActor
): Promise<boolean> {
  if (response === 'accept' || response === 'auto_draft_next') {
    const started = await startTaken(runtime, proposal, { response, by })
    if (started === 'covered' || started === 'closed') {
      return false
    }
  } else {
    await declineProposalItem(runtime, proposal, by)
  }
  for (const answered of [proposal, ...also]) {
    settleSuggestionOfProposal(runtime, answered, response)
  }
  return true
}
