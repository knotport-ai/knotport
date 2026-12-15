// Submit only the named line. Other drafts are recovery data, never part of this request.
// The wire text also names the line for readers that predate questionLine.
import { BOT_ITEM_LIMITS } from './bot-items'
import type { BotItemPendingComment } from './bot-item-pending-comments'
import type { BotItemQuestionShape } from './bot-item-ask'
import {
  botItemHeldAnswersComment,
  botItemHeldAnswersOverLimit,
  type BotItemHeldAnswer,
  type BotItemHeldAnswersLimit
} from './bot-item-held-answers'
import type { BotItemQuestionStepsSend } from './use-bot-item-question-steps'

export function sendBotItemLineAnswer(
  { askId, shape }: { askId: string; shape: BotItemQuestionShape },
  index: number,
  answer: BotItemHeldAnswer,
  send: BotItemQuestionStepsSend
): BotItemHeldAnswersLimit | null {
  if (!askId || !shape.decisions[index] || !answer.words.trim()) {
    throw new Error('An answer needs an ask, a question line and words or image marks.')
  }
  if (shape.decisions.length === 1) {
    if (answer.words.length > BOT_ITEM_LIMITS.text) {
      return { kind: 'text', max: BOT_ITEM_LIMITS.text }
    }
    send(answer.words, answer.images, askId, false, answer.skills, undefined, {
      askId,
      shape,
      answers: [answer.words],
      line: { index, answer }
    })
    return null
  }
  const only = shape.decisions.map((_, at) => (at === index ? answer : null))
  const limit = botItemHeldAnswersOverLimit(shape, only)
  if (limit) {
    return limit
  }
  const { text, paths, skills, answers } = botItemHeldAnswersComment(shape, only)
  send(text, paths, askId, undefined, skills, undefined, {
    askId,
    shape,
    answers,
    line: { index, answer }
  })
  return null
}

/** Read the queue at the instant of submission, including previous clients' batched sends. */
export function botItemLinePending(
  entries: readonly BotItemPendingComment[],
  askId: string,
  index: number
): boolean {
  return entries.some(({ intent }) => intent?.askId === askId && intent.answers[index] != null)
}
