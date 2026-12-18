import type { SharedTaskView } from './shared-task-approval'
import type { BotItem, BotItemEvent } from './bot-items'
import type { ChatTask } from './bot-chat-tasks'
import { botItemAnswerWords } from './bot-item-answer-lines'
import { botItemHostWaitingAsk, botItemQuestionPairing } from './bot-item-question-answers'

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
