// A yes becomes work: under a new item in the Home Chat of the bot that does it, or under the item that
// asked. The bot, its Home Chat and what is open are checked again in the turn that writes it, and no bot
// can change in that turn. What can't start is taken back, so its proposal waits for its owner again, and
// what something else already does ends for that.
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import { BotFailureError } from '../../../shared/bots/bot-failure-copy'
import { BOT_ITEM_LIMITS } from '../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { BotItemStart, BotItemStartAnswer, BotItemStarted } from '../bot-item-starts'
import { dismissBotItemQuestionNotice } from '../bot-item-question-notice'
import { botHomeMailSession } from '../bot-mail-chat'
import { aboutProposal } from './goal-active-work'
import { cannotStart, cannotStartNow, executorOf } from './goal-executor'
import { itemLinksOf } from './goal-open-item'
import { withKnownRuns } from './goal-open-work'
import { preparedContext } from './goal-proposal-item'
import type { GoalStartAnswer, StoredGoalProposal } from './goal-proposal-row'

/** `covered`: something open already does it. `closed`: the item that asked is closed, so nothing asks. */
export type GoalStarted = 'started' | 'covered' | 'closed'

/** What a yes says when how it was given can't be read. */
const PLAIN_YES: GoalStartAnswer = { response: 'accept', by: { kind: 'owner' } }

/** The request of the one answer a proposal's yes writes, wherever it was given without one of its own. */
export const startRequestOf = ({ id }: Pick<StoredGoalProposal, 'id'>): string =>
  `goal-proposal:${id}`

const starting = new Map<string, Promise<GoalStarted>>()

/** One start at a time: the owner's answer and the minute that finishes owed ones may both ask. */
export function startAccepted(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal,
  answer: GoalStartAnswer = proposal.startAnswer ?? PLAIN_YES
): Promise<GoalStarted> {
  const { id } = proposal
  const going =
    starting.get(id) ?? start(runtime, proposal, answer).finally(() => starting.delete(id))
  starting.set(id, going)
  return going
}

async function start(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal,
  { response, by }: GoalStartAnswer
): Promise<GoalStarted> {
  const { id, itemUid: uid } = proposal
  if (!uid) {
    return 'closed'
  }
  let started: BotItemStarted
  try {
    started = await startUnder(runtime, proposal, uid, {
      // Only what they said: the ask is its bot's text, and the item has it as its description.
      text: GOAL_ANSWERS[response],
      by,
      requestId: startRequestOf(proposal)
    })
  } catch (error) {
    if (error instanceof BotFailureError) {
      await runtime.goals.startRefused(id)
    }
    throw error
  }
  if (started.state === 'covered') {
    await runtime.goals.startCovered(id, started.uid)
    return 'covered'
  }
  if (started.state === 'closed') {
    await runtime.goals.startRefused(id)
    return 'closed'
  }
  await runtime.goals.itemStarted(id)
  await tellStarted(runtime, uid)
  return 'started'
}

/** Writes a yes as work under `uid`, and nothing at all when its bot may not start any more. Throws why.
 *  Never handed to another bot in its place: its owner said yes to this one. */
export async function startUnder(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal,
  uid: string,
  answer: BotItemStartAnswer
): Promise<Exclude<BotItemStarted, { state: 'moved' }>> {
  const bots = runtime.bots.list()
  const refusal = cannotStart(proposal, bots)
  if (refusal) {
    throw refusal
  }
  const bot = executorOf(proposal, bots)!
  // Making its Home Chat changes its bot, so that is over before the turn that lets none change.
  const home =
    proposal.startOwed || bot.chatSessionId === null ? await botHomeMailSession(runtime, bot) : null
  const chatId = proposal.startOwed && home ? runtime.botItems.chatRootOf(home) : null
  const started = await runtime.bots.serialize(async () => {
    const late = cannotStartNow(runtime, proposal, chatId)
    if (late) {
      throw late
    }
    const start: BotItemStart = {
      uid,
      botId: bot.id,
      about: withKnownRuns(runtime, aboutProposal(proposal)),
      ...(chatId === null ? {} : { make: itemToMake(chatId, proposal) }),
      // Found again by what it is about, and told when that is merged or closed.
      links: itemLinksOf(proposal),
      answer
    }
    const apart: string[] = []
    for (;;) {
      const found = await runtime.botItems.store().startFor({ ...start, apart })
      if (found.state !== 'covered' || !(await runtime.goals.isApart(proposal.id, found.uid))) {
        return found
      }
      // By its title it is the same. By what its owner said yes to it is not, so the next one is looked at.
      apart.push(found.uid)
    }
  })
  if (started.state === 'moved') {
    throw new BotFailureError('proposalItemMoved')
  }
  return started
}

/** What every client reads differently once an item started, and the mail that wakes its bot. */
async function tellStarted(runtime: KnotportRuntimeService, uid: string): Promise<void> {
  dismissBotItemQuestionNotice(uid, undefined, (notice) =>
    runtime.dismissMobileNotification?.(notice)
  )
  const item = await runtime.botItems.store().get(uid)
  if (item) {
    runtime.botItems.numbers.saw(item.number)
    runtime.botItems.changed([item])
  }
  // The answer is stored and its mail owed; the reply never waits on the chat taking it.
  void runtime.botItems
    .sendOwedMail()
    .catch((error: unknown) => console.warn('[goals] mailing an answer failed', error))
}

/** What is asked for is the bot's own text and stays its item's description. */
const itemToMake = (
  chatId: string,
  proposal: StoredGoalProposal
): NonNullable<BotItemStart['make']> => ({
  chatId,
  source: { kind: 'home', title: 'Home Chat' },
  title: proposal.title,
  description: [proposal.ask, preparedContext(proposal)]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, BOT_ITEM_LIMITS.description),
  status: 'working'
})
