// A yes given on the item that asks for a proposal. It is held to what a yes given anywhere else is, before
// the item moves or its bot is told of it. One that can't start is kept there as its owner gave it: it wakes
// nobody, the item still asks, and they read why at once.
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import { GOAL_ANSWERS } from '../../../../shared/bots/bot-goal-answers'
import { botItemQuestionShape } from '../../../../shared/bots/bot-item-ask'
import { isOpenBotItemStatus } from '../../../../shared/bots/bot-items'
import { BotItemError } from '../../../bots/bot-item-error'
import type { BotItemStartAnswer } from '../../../bots/bot-item-starts'
import { assertBotItemText } from '../../../bots/bot-items-input'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { acceptanceOf } from '../../../bots/goals/goal-acceptance'
import {
  aboutProposal,
  type ActiveWork,
  type BesideWork
} from '../../../bots/goals/goal-active-work'
import { settleMovingItems } from '../../../bots/goals/goal-briefed-item'
import { GOAL_CLOSE_NOTES, keptNote } from '../../../bots/goals/goal-close-notes'
import { noteOnItem } from '../../../bots/goals/goal-item-note'
import { readOpenItems } from '../../../bots/goals/goal-open-work'
import { goalResponseOfReply } from '../../../bots/goals/goal-proposal-item'
import { isOpenProposal, type StoredGoalProposal } from '../../../bots/goals/goal-proposal-row'
import { startAccepted, startRequestOf, startUnder } from '../../../bots/goals/goal-started-item'
import { settleSuggestionOfProposal } from '../../../bots/goals/goal-suggestion-mirror'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import type { RpcContext } from '../core'

type Runtime = RpcContext['runtime']

/** An owner's yes on the item. `text`: null when they said nothing, and only moved it on. `requestId`: the
 *  sender's own for it, when it has one. `confirmBeside`: what it says they were told of. */
export type YesOnItem = Omit<BotItemStartAnswer, 'requestId' | 'text'> & {
  text: string | null
  requestId?: string
  confirmBeside?: readonly string[]
}
type Answer = { said: BotItemStartAnswer; unsaid: boolean; confirmBeside: readonly string[] }

/** `eventId`: their words on the item. `why`: nothing was started, and they still wait there. */
export type YesOutcome = { eventId: number | null; why?: BotFailureError }

/** What stands on the item may change while it is read; then it is read again. */
const READS = 3

/** Whether these words say yes to a proposal: its answer, alone or with more after it. */
export const saysYes = (text: string): boolean =>
  goalResponseOfReply(text) === 'accept' || text.trim().startsWith(`${GOAL_ANSWERS.accept}, `)

const coveredBy = (title: string): BotFailureError =>
  new BotFailureError('proposalCovered', { title })
export const besideOf = ({ title, confirm }: Pick<BesideWork, 'title' | 'confirm'>) =>
  new BotFailureError('proposalBeside', { title, confirm })

/** Why a yes started nothing because of what is open, as its owner reads it. */
export const heldBack = ({
  taken,
  beside
}: {
  taken?: Pick<ActiveWork, 'title'>
  beside?: Pick<BesideWork, 'title' | 'confirm'>
}): BotFailureError | null => (taken ? coveredBy(taken.title) : beside ? besideOf(beside) : null)

/** Starts what the item asks for, or says why it can't. Null when it asks for no proposal, or not any more:
 *  what its owner said there is then for its bot, as on any item. The caller tells its clients, and sends
 *  its mail. */
export async function yesOnItem(
  runtime: Runtime,
  uid: string,
  said: YesOnItem
): Promise<YesOutcome | null> {
  if (said.text !== null) {
    assertBotItemText('text', said.text)
  }
  const items = runtime.botItems.store()
  let asked: StoredGoalProposal | null = null
  for (let read = 0; read < READS; read += 1) {
    asked = await runtime.goals.askedOn(uid)
    const taking = asked?.retireOwed === true
    if (asked && taking) {
      // A briefing is taking it from this item: whether the item goes with that or stays comes first.
      await settleMovingItems(runtime, [asked.id])
    }
    const item = asked && (await items.get(uid))
    if (!asked || !item) {
      return null
    }
    if (!isOpenBotItemStatus(item.status)) {
      if (taking) {
        throw new BotItemError('item_closed', `Item ${item.number} is ${item.status}.`)
      }
      return null
    }
    const outcome = taking ? 'changed' : await take(runtime, asked, item, answerOf(asked, said))
    if (outcome !== 'changed') {
      return outcome
    }
  }
  return hold(
    runtime,
    asked!,
    uid,
    answerOf(asked!, said),
    new BotFailureError('proposalItemsUnread')
  )
}

const answerOf = (
  asked: StoredGoalProposal,
  { text, requestId, confirmBeside = [], ...said }: YesOnItem
): Answer => ({
  said: {
    ...said,
    text: text ?? GOAL_ANSWERS.accept,
    requestId: requestId ?? startRequestOf(asked)
  },
  unsaid: text === null,
  confirmBeside
})

/** The same for items their owner moves to In progress. `started` has what each start wrote, by item; one
 *  that could not start is neither there nor in `rest`, and `why` is the first reason. */
export async function yesByMoving(
  runtime: Runtime,
  items: readonly BotItemRecord[],
  said: YesOnItem
): Promise<{ started: Map<string, number | null>; rest: string[]; why?: BotFailureError }> {
  const started = new Map<string, number | null>()
  const rest: string[] = []
  let why: BotFailureError | undefined
  for (const { uid, status } of items) {
    const yes = status === 'working' ? null : await yesOnItem(runtime, uid, said)
    if (!yes) {
      rest.push(uid)
    } else if (yes.why) {
      why ??= yes.why
    } else {
      started.set(uid, yes.eventId)
    }
  }
  return { started, rest, ...(why ? { why } : {}) }
}

async function take(
  runtime: Runtime,
  proposal: StoredGoalProposal,
  item: BotItemRecord,
  answer: Answer
): Promise<YesOutcome | 'changed' | null> {
  const carried = proposal.itemUid === item.uid
  if (carried && isOpenProposal(proposal)) {
    return takeOpen(runtime, proposal, item.uid, answer)
  }
  if (item.status !== 'needs_you' || !(await stillAsks(runtime, item))) {
    return null
  }
  if (carried && proposal.state === 'accepted') {
    // They said yes somewhere else, and its item is only now hearing of it. Refused, it waits again.
    await startAccepted(runtime, proposal).catch((error: unknown) => {
      if (!(error instanceof BotFailureError)) {
        throw error
      }
    })
    return 'changed'
  }
  return takeEnded(runtime, proposal, item.uid, answer)
}

async function takeOpen(
  runtime: Runtime,
  proposal: StoredGoalProposal,
  uid: string,
  answer: Answer
): Promise<YesOutcome | 'changed'> {
  const { goals } = runtime
  if (proposal.state !== 'presented') {
    // Its item asks already; that is stored a moment later.
    await goals.proposalPresented(proposal.id)
  }
  const known = await acceptanceOf(runtime, [proposal])
  if (known instanceof BotFailureError) {
    return hold(runtime, proposal, uid, answer, known)
  }
  const { by } = answer.said
  const outcome = await goals.respond(
    proposal.botId,
    proposal.id,
    'accept',
    { kind: 'owner', device: by.device ? 'phone' : 'desktop' },
    false,
    Date.now(),
    { by, itemUid: uid, confirmBeside: answer.confirmBeside, ...known }
  )
  const held = outcome.ok ? null : heldBack(outcome)
  if (held) {
    return hold(runtime, proposal, uid, answer, held)
  }
  if (!outcome.ok || 'handled' in outcome) {
    return 'changed'
  }
  let started: BotFailureError | 'started' | 'closed'
  try {
    started = await begin(runtime, proposal, uid, answer)
  } catch (error) {
    await goals.startRefused(proposal.id)
    throw error
  }
  if (started !== 'started') {
    await goals.startRefused(proposal.id)
    return started === 'closed' ? 'changed' : hold(runtime, proposal, uid, answer, started)
  }
  await goals.itemStarted(proposal.id)
  settleSuggestionOfProposal(runtime, proposal, 'accept')
  runtimeGoals(runtime).changed(proposal.botId)
  return posted(runtime, uid, answer)
}

/** Its proposal ended, but its owner kept the item and says yes there now. Only what would do it twice, or
 *  can't do it at all, still stands in the way. */
async function takeEnded(
  runtime: Runtime,
  proposal: StoredGoalProposal,
  uid: string,
  answer: Answer
): Promise<YesOutcome | 'changed'> {
  const openItems = await readOpenItems(runtime)
  if (!openItems) {
    return hold(runtime, proposal, uid, answer, new BotFailureError('proposalItemsUnread'))
  }
  // Started somewhere else, that one is not this item's own.
  const elsewhere = proposal.state === 'accepted' && proposal.itemUid !== uid
  const own = [{ id: elsewhere ? '' : proposal.id, itemUid: uid, retiredItemUid: null }]
  const taken = await runtime.goals.activeWork({ ...aboutProposal(proposal), own }, openItems)
  const beside = taken
    ? null
    : await runtime.goals.askBeside(proposal.id, openItems, own, answer.confirmBeside)
  const started =
    heldBack({ ...(taken ? { taken } : {}), ...(beside ? { beside } : {}) }) ??
    (await begin(runtime, { ...proposal, startOwed: false }, uid, answer))
  return started === 'closed'
    ? 'changed'
    : started === 'started'
      ? posted(runtime, uid, answer)
      : hold(runtime, proposal, uid, answer, started)
}

async function begin(
  runtime: Runtime,
  proposal: StoredGoalProposal,
  uid: string,
  { said }: Answer
): Promise<BotFailureError | 'started' | 'closed'> {
  try {
    const started = await startUnder(runtime, proposal, uid, said)
    if (started.state !== 'covered') {
      return started.state
    }
    const other = await runtime.botItems.store().get(started.uid)
    return coveredBy(other?.title ?? proposal.title)
  } catch (error) {
    if (error instanceof BotFailureError) {
      return error
    }
    throw error
  }
}

const posted = async (
  runtime: Runtime,
  uid: string,
  { said: { requestId } }: Answer
): Promise<YesOutcome> => ({
  eventId: await runtime.botItems.store().ownerCommentByRequest(uid, requestId)
})

/** Keeps their words there, if they said any, and says on the item once what stands in the way. */
async function hold(
  runtime: Runtime,
  { id }: StoredGoalProposal,
  uid: string,
  { said, unsaid }: Answer,
  why: BotFailureError
): Promise<YesOutcome> {
  if (unsaid) {
    return { eventId: null, why }
  }
  const eventId = await runtime.botItems.store().holdOwnerAnswer(uid, said)
  const note = noteOf(why)
  if (note !== null) {
    await noteOnItem(runtime, { id, itemUid: uid }, note)
  }
  return { eventId, why }
}

/** What the item says of it, which its bot reads as well: never what its owner alone was told, which is
 *  another bot's work by its title. Null where it is over by itself in a moment. */
const noteOf = ({ message, data }: BotFailureError): string | null => {
  const { code } = data.botFailure
  if (code === 'proposalCovered') {
    return keptNote(GOAL_CLOSE_NOTES.covered)
  }
  if (code === 'proposalBeside') {
    return GOAL_CLOSE_NOTES.beside
  }
  return code === 'proposalItemsUnread' ? null : message
}

/** Whether what the item asks now is what its proposal asked, and no later question of its bot's. */
async function stillAsks(
  runtime: Runtime,
  { uid, questionEvent }: BotItemRecord
): Promise<boolean> {
  if (questionEvent === null) {
    return false
  }
  const [event] = await runtime.botItems.store().eventsBefore(uid, questionEvent + 1, 1)
  const replies = event?.id === questionEvent ? botItemQuestionShape(event.data).decisions : []
  const labels = replies.flatMap((decision) => decision.replies.map(({ label }) => label))
  return labels.includes(GOAL_ANSWERS.accept) && labels.includes(GOAL_ANSWERS.less_like_this)
}
