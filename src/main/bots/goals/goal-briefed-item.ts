// The item of a proposal a briefing shows. None asks while it waits there: one that asked before is
// closed, and a yes starts a new one with the bot that proposed it, in that bot's own Home Chat.
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { Bot } from '../../../shared/bot-types'
import { BOT_ITEM_LIMITS } from '../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeMailSession } from '../bot-mail-chat'
import type { BotItemOwnerActor } from '../bot-items-input'
import { settleProposalsOfItems } from './goal-item-settlement'
import { dismissBotItemQuestionNotice } from '../bot-item-question-notice'
import { answerProposalItem, GOAL_CLOSE_NOTES, preparedContext } from './goal-proposal-item'
import type { GoalStartAnswer, StoredGoalProposal } from './goal-proposal-row'
import type { GoalResponseOutcome } from './goal-store-types'
import { settleSuggestionOfProposal } from './goal-suggestion-mirror'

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

/** What a yes says when how it was given can't be read. */
const PLAIN_YES: GoalStartAnswer = { response: 'accept', by: { kind: 'owner' } }

const starting = new Map<string, Promise<void>>()

/** One start at a time: the owner's answer and the minute that finishes owed ones may both ask. */
function startProposalItem(...start: Parameters<typeof makeStartedItem>): Promise<void> {
  const uid = start[2]
  const going = starting.get(uid) ?? makeStartedItem(...start).finally(() => starting.delete(uid))
  starting.set(uid, going)
  return going
}

/** Makes the item an accepted proposal is worked under, under the id reserved for it: done twice, it
 *  changes nothing. What is asked for is the bot's own text and stays its item's description; the
 *  owner's comment says only what they said. */
async function makeStartedItem(
  runtime: KnotportRuntimeService,
  bot: Bot,
  uid: string,
  proposal: StoredGoalProposal,
  words: string,
  actor: BotItemOwnerActor
): Promise<void> {
  const items = runtime.botItems.store()
  if (!(await items.get(uid))) {
    const chatId = runtime.botItems.chatRootOf(await botHomeMailSession(runtime, bot))
    await items.add(
      {
        uid,
        ownerBotId: bot.id,
        chatId,
        source: { kind: 'home', title: 'Home Chat' },
        title: proposal.title,
        description: [proposal.ask, preparedContext(proposal)]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, BOT_ITEM_LIMITS.description),
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: bot.id, chatId }
    )
  }
  await items.ownerComment(uid, words, actor, [], undefined, `goal-proposal:${proposal.id}`)
  await runtime.goals.itemStarted(proposal.id)
  const item = await items.get(uid)
  if (item) {
    runtime.botItems.numbers.saw(item.number)
    runtime.botItems.changed([item])
  }
  // The answer is stored and its mail owed; the reply never waits on the chat taking it.
  void runtime.botItems
    .sendOwedMail()
    .catch((error: unknown) => console.warn('[goals] mailing an answer failed', error))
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

/** What the item of a proposal that ended says. */
const endedNote = ({ goalStatus, state }: StoredGoalProposal): string =>
  goalStatus === 'archived'
    ? GOAL_CLOSE_NOTES.ended
    : state === 'expired'
      ? GOAL_CLOSE_NOTES.expired
      : GOAL_CLOSE_NOTES.withdrawn

/** Closes the item a briefing took a proposal from, unless its owner turned to it meanwhile: then it
 *  stays open, carries the proposal again, and what they answered there counts. The item of one that
 *  ended closes too while it still asks. The debt is paid last, so whatever cuts this short leaves it
 *  for the next minute. Returns the bots whose goals read differently for it. */
async function letItemGo(runtime: KnotportRuntimeService, id: string): Promise<string[]> {
  const proposal = await runtime.goals.proposal(id)
  if (!proposal?.retireOwed) {
    return []
  }
  const { botId, itemUid, retiredItemUid: uid, retiredItemVersion: version } = proposal
  if (itemUid) {
    return readKeptItem(runtime, proposal, itemUid)
  }
  const items = runtime.botItems.store()
  const waits = proposal.state === 'presented' && proposal.goalStatus !== 'archived'
  const end = !uid
    ? 'gone'
    : waits
      ? await items.closeUntouched(uid, version, GOAL_CLOSE_NOTES.briefed)
      : await items.closeAsking(uid, endedNote(proposal))
  if (uid && end === 'kept') {
    // One that ended just now is closed in the next minute, as such.
    return (await runtime.goals.keepItem(id)) ? readKeptItem(runtime, proposal, uid) : []
  }
  if (uid && end === 'closed') {
    dismissBotItemQuestionNotice(uid, undefined, (notice) =>
      runtime.dismissMobileNotification?.(notice)
    )
    const closed = await items.get(uid)
    runtime.botItems.changed(closed ? [closed] : [])
  }
  await runtime.goals.itemRetired(id)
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
        await startOwedItem(runtime, proposal)
        changed.add(proposal.botId)
      }
    } catch (error) {
      console.warn('[goals] an item could not follow its proposal', error)
    }
  }
  return [...changed]
}

/** Starts what a yes still owes, in the words it was given in and as the one who gave it, however late
 *  that is. A failure is stored, so every client can say that it did not start yet, and tried again
 *  within the minute. */
async function startOwedItem(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal
): Promise<void> {
  const bot = runtime.bots.list().find(({ id }) => id === proposal.botId)
  if (!bot || !proposal.itemUid) {
    return
  }
  const { response, by } = proposal.startAnswer ?? PLAIN_YES
  try {
    await startProposalItem(runtime, bot, proposal.itemUid, proposal, GOAL_ANSWERS[response], by)
  } catch (error) {
    console.warn('[goals] an accepted proposal could not start', error)
    await runtime.goals.itemStartFailed(proposal.id)
  }
}

/** What an owner's answer changes outside the goal store, for the proposal and for the same thing
 *  other bots proposed. Returns the bots whose goals now read differently. */
export async function carryOutAnswer(
  runtime: KnotportRuntimeService,
  { proposal, also }: Pick<Extract<GoalResponseOutcome, { also: unknown }>, 'proposal' | 'also'>,
  response: GoalProposalResponse,
  actor: BotItemOwnerActor
): Promise<string[]> {
  await (proposal.startOwed
    ? startOwedItem(runtime, proposal)
    : answerProposalItem(runtime, proposal, response, actor))
  for (const answered of [proposal, ...also]) {
    settleSuggestionOfProposal(runtime, answered, response)
  }
  return [...new Set([proposal, ...also].map(({ botId }) => botId))]
}
