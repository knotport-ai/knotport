import type { SharedTaskView } from './shared-task-approval'
import type { BotItem, BotItemEvent } from './bot-items'
import type { ChatTask } from './bot-chat-tasks'
import { botItemAnswerWords } from './bot-item-answer-lines'
import {
  botItemHostWaitingAsk,
  botItemQuestionPairing,
  type BotItemWaitingView
} from './bot-item-question-answers'

/** Each write names the original lines, even after earlier lines disappear from the list. */
export type DecisionWrite = {
  uid: string
  askId: string
  lines: readonly number[]
  open: readonly number[]
  words: string
  settled?: boolean
}

export function decisionLines(item: BotItem): number[] {
  return item.question?.decisions?.map((line, index) => line.line ?? index) ?? [0]
}

export function remainingDecisionLines(
  writes: readonly DecisionWrite[],
  uid: string,
  askId: string,
  open: readonly number[]
): readonly number[] {
  const taken = new Set(writes.flatMap((w) => (w.uid === uid && w.askId === askId ? w.lines : [])))
  return taken.size ? open.filter((line) => !taken.has(line)) : open
}

/** The live host row wins over an old send, including on reopen, replacement and cancel. */
export function projectDecisionItem(item: BotItem, writes: readonly DecisionWrite[]): BotItem {
  const q = item.question
  if (
    !writes.length ||
    item.status !== 'needs_you' ||
    !q ||
    botItemHostWaitingAsk(item) !== q.eventId
  ) {
    return item
  }
  const open = decisionLines(item)
  const left = remainingDecisionLines(writes, item.uid, q.eventId, open)
  if (left.length === open.length) {
    return item
  }
  if (!left.length) {
    return { ...item, status: 'working', question: null, waitingAsk: undefined }
  }
  const decisions = q.decisions?.flatMap((line, index) =>
    left.includes(open[index]!) ? [{ ...line, line: open[index]! }] : []
  )
  return {
    ...item,
    question: {
      ...q,
      decisions,
      text: decisions?.map((line) => line.question).join('\n') ?? q.text
    }
  }
}

export function projectDecisionTask(task: ChatTask, writes: readonly DecisionWrite[]): ChatTask {
  const { state } = task
  if (state.kind !== 'needs-you' || !writes.length) {
    return task
  }
  const write = writes.find(
    (w) => w.uid === task.uid && (state.askId ? w.askId === state.askId : !w.settled)
  )
  if (!write) {
    return task
  }
  const open = state.openLines ?? write.open
  const left = remainingDecisionLines(writes, task.uid, write.askId, open)
  if (left.length === open.length) {
    return task
  }
  return {
    ...task,
    state: left.length
      ? { ...state, questions: left.length, prompt: open[0] === left[0] ? state.prompt : undefined }
      : { kind: 'working', with: [] }
  }
}

/** Recover the answer after relaunch from the same pairing as the activity timeline. */
export function decisionAnswer(
  item: BotItem,
  events: readonly BotItemEvent[],
  askId?: string
): string {
  const questions = botItemQuestionPairing(item, events).questions
  const entry = askId ? questions.get(askId) : [...questions.values()].at(-1)
  const words = entry?.answers.flatMap((answer, index) =>
    answer ? (botItemAnswerWords(entry.shape, index, answer.data) ?? []) : []
  )
  if (words?.length) {
    return words.join(' · ')
  }
  const answer = events.findLast(
    (e) => e.kind === 'commented' && e.actor.kind === 'owner' && askId && e.data.answers === askId
  )
  return typeof answer?.data.text === 'string' ? answer.data.text : ''
}

/** What became of an ask, by the item's own events. `unknown` while the ones read so far don't settle
 *  it: the ask or its last answer may be on another page. */
export type DecisionOutcome = 'answered' | 'unanswered' | 'unknown'

/** "1. ", "2)", "(3)": a line of a list, which may be of questions. A number like 1.5 is not one. */
const NUMBERED_LINE = /^[\s>*_#(\uFF08-]*\d{1,2}[.)\u3001\uFF0E\uFF09](?!\d)/m
const QUESTION_MARKS = /[?\uFF1F]+/
/** Less a question mark right after it, which ends the sentence. */
const WEB_ADDRESS = /https?:\/\/[^\s\uFF1F]*[^\s?\uFF1F]/g
/** Around a question's mark: words on its own line right up to it, then only closing Markdown. A mark
 *  inside a link or code (`/list?page=2`, `a?.b`, `a ? b : c`) or on its own ends no question. */
const WORDS_BEFORE_MARK = /\p{L}[^\n]*[^\s.!:;\u3002\uFF01]$/u
const END_AFTER_MARK = /^[*_~]*(?:\s|$)/

/** Whether an ask is a plain comment that asks exactly one question, which any reply to it answers.
 *  One that lists things, asks twice or asks nothing in so many words is not, nor is one whose
 *  questions this build can't read (a newer host's, say): there is no telling how many there are. */
function asksOnePlainQuestion({ data }: BotItemEvent): boolean {
  if (data.ask !== undefined || typeof data.text !== 'string' || NUMBERED_LINE.test(data.text)) {
    return false
  }
  const [before = '', after, ...more] = data.text.replace(WEB_ADDRESS, '').split(QUESTION_MARKS)
  return (
    after !== undefined &&
    more.length === 0 &&
    WORDS_BEFORE_MARK.test(before) &&
    END_AFTER_MARK.test(after)
  )
}

/** Whether a reply says it answers some of an ask's questions, not the ask. */
function answersByLine({ data }: BotItemEvent): boolean {
  return data.questionLine !== undefined || Array.isArray(data.decisions)
}

/** `answered` only on proof that names the ask: an answer to each of its questions, or the owner's
 *  acceptance of it. One sent on with a question skipped, dismissed or replaced is `unanswered`, and
 *  one whose questions can't be read stays `unknown`. */
export function decisionOutcome(
  item: BotItemWaitingView,
  events: readonly BotItemEvent[],
  askId: string
): DecisionOutcome {
  if (botItemHostWaitingAsk(item) === askId) {
    return 'unanswered'
  }
  const asked = events.find((event) => event.id === askId)
  if (!asked) {
    return 'unknown'
  }
  const byOwner = events.filter(({ actor }) => actor.kind === 'owner')
  const replies = byOwner.filter(({ kind, data }) => kind === 'commented' && data.answers === askId)
  const entry = botItemQuestionPairing(item, events).questions.get(askId)
  if (
    entry?.ended ||
    replies.some(({ data }) => Array.isArray(data.skipped) && data.skipped.length > 0)
  ) {
    return 'unanswered'
  }
  const answered = entry
    ? // A reply that names no question took the first open one, which proves nothing unless it names the ask.
      entry.answers.every(
        (answer, line) => answer !== null && (!entry.byOrder[line] || answer.data.answers === askId)
      )
    : asksOnePlainQuestion(asked) && replies.length > 0 && !replies.some(answersByLine)
  const accepted = byOwner.some(
    ({ kind, data }) => kind === 'status' && data.cause === 'accept' && data.delivery === askId
  )
  return answered || accepted ? 'answered' : 'unknown'
}

export function projectSharedQuestion(view: SharedTaskView, writes: readonly DecisionWrite[]) {
  const ask = view.question
  if (!ask?.waiting || !writes.length) {
    return ask
  }
  const lines = ask.lines.map((line, i) => {
    const write = writes.find(
      (w) => w.uid === view.origin.uid && w.askId === ask.eventId && w.lines.includes(i)
    )
    return !line.answered && write ? { ...line, answered: true, answerText: write.words } : line
  })
  return { ...ask, lines, waiting: lines.some((line) => !line.answered) }
}
