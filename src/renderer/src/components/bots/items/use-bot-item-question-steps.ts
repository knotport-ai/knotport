import type { BotItemCommentPreparation } from '../../../../../shared/bots/bot-item-pending-comments'
// Send one answer per request. The pending queue and the draft store key each
// reply by the original ask and line so it cannot migrate to a replacement.
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useBotItemAnswerSend } from './bot-item-answer-sent'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  BotItem,
  BotItemCommentSkill,
  BotItemEvent
} from '../../../../../shared/bots/bot-items'
import { botItemCommentFiles } from '../../../../../shared/bots/bot-item-comment-files'
import {
  botItemQuestionLine,
  type BotItemQuestionShape
} from '../../../../../shared/bots/bot-item-ask'
import type { BotItemQuestionStepsSend } from '../../../../../shared/bots/use-bot-item-question-steps'
import { sendBotItemLineAnswer } from '../../../../../shared/bots/bot-item-line-answer'
import {
  botItemHeldAnswer,
  type BotItemHeldAnswer,
  type BotItemHeldAnswersLimit
} from '../../../../../shared/bots/bot-item-held-answers'
import {
  botItemAskLine,
  botItemWaitingAsk,
  botItemWaitingLine
} from '../../../../../shared/bots/bot-item-question-answers'
import {
  botItemWaitsOnNoQuestion,
  createBotItemReplyTargetHook
} from '../../../../../shared/bots/bot-item-reply-target'
import type { BotItemPendingComment } from '../../../../../shared/bots/bot-item-pending-comments'
import { botItemSentAnswers } from '../../../../../shared/bots/bot-item-sent-answers'
import { botItemCommentDraftScope, botItemReplyTargetDrafts } from './bot-item-comment-draft'
import {
  botItemHeldAnswersScope,
  saveBotItemLineDraft,
  botItemHeldAnswersLimitNotice
} from './bot-item-held-answers'
import {
  readNativeChatComposerDraft,
  subscribeToNativeChatComposerDraft
} from '../../native-chat/drafts/native-chat-composer-draft-store'

const NO_ASK: BotItemQuestionShape = { body: '', decisions: [] }

const useBotItemReplyTarget = createBotItemReplyTargetHook(
  { useCallback, useLayoutEffect, useRef, useSyncExternalStore },
  botItemReplyTargetDrafts
)

export type BotItemQuestionSteps = {
  askId: string
  lines: readonly number[]
  pick: (index: number, words: string) => BotItemHeldAnswersLimit | null
  bind: (index: number) => void
}

export type BotItemQuickReplyActions = {
  send: (text: string) => void
  edit: (text: string) => void
  /** A held answer back into the box, its files and skills too, to change and hold again; `plain`:
   *  answers held for an earlier ask, as a comment of its own answering no line. True once the box's
   *  draft is saved, when the held copy may go. */
  restore: (answer: BotItemHeldAnswer, plain?: boolean) => boolean
  /** Answer in the comment box: it takes focus, glowing once, with `words` after its own. */
  type: (words?: string) => void
  /** Ends the waiting ask unanswered, every open line of it, without telling the bot. Absent where the
   *  bot's host has no Dismiss. */
  dismiss?: () => void
  /** Sends the delivery that closed the item back: it reopens and its bot wakes. Only on such an item. */
  requestChanges?: () => void
  /** The waiting ask of several questions, all its lines at once. */
  steps?: BotItemQuestionSteps | null
  /** Per ask, the answers of its sends on their way, by line. */
  failed?: ReadonlyMap<string, readonly (string | null)[]>
  sent?: ReadonlyMap<string, readonly (string | null)[]>
}

// Plain Needs you comments have no structured lines. Only bind the loaded
// bot-authored event, never owner notes, peer mail or an already settled ask.
function proseQuestion(item: BotItem, events: readonly BotItemEvent[]) {
  if (item.status !== 'needs_you' || !item.question || item.waitingAsk) {
    return null
  }
  const event = events.find((entry) => entry.id === item.question?.eventId)
  if (
    event?.kind !== 'commented' ||
    event.actor.kind !== 'bot' ||
    event.data.botMailId ||
    event.data.ask
  ) {
    return null
  }
  const line = botItemQuestionLine(botItemCommentFiles(item.question.text).words)
  return line ? { id: event.id, eventId: event.id, line, replies: false } : null
}

function prepareComment(
  send: BotItemQuestionStepsSend,
  preparation: BotItemCommentPreparation | undefined
): BotItemQuestionStepsSend {
  return preparation
    ? (text, paths, questionId, plain, skills, skipped, intent) =>
        send(text, paths, questionId, plain, skills, skipped, intent, preparation)
    : send
}

export function useBotItemQuestionSteps(
  bot: Bot,
  item: BotItem,
  events: readonly BotItemEvent[],
  /** `questionId`: the ask the text answers, so a reply that lands after a new question is refused;
   *  `plain`: it answers none; `intent`: what it answers, kept on this device. */
  sendComment: BotItemQuestionStepsSend,
  pending: readonly BotItemPendingComment[],
  /** The item's Activity is read: until then a question may be there unseen. */
  eventsRead = false
) {
  // An answer sent closes the item where it floats (the Activity popover).
  const t = useTranslate()
  const send = useBotItemAnswerSend(sendComment)
  // As cheap as the box's own waiting-line read, on each render.
  const asked = botItemWaitingAsk(item, events)
  const waiting = asked && asked.shape.decisions.length > 1 ? asked : null
  const askId = waiting?.askId ?? ''
  const shape = waiting?.shape ?? NO_ASK
  // One question, or one in prose: the box names it until its × closes.
  const oneLine = waiting ? null : (botItemWaitingLine(item, events) ?? proseQuestion(item, events))
  const sent = botItemSentAnswers(pending)
  const sending = (waiting && sent.get(askId)) || null
  const skipping = pending.find(
    (entry) => entry.intent?.askId === askId && !entry.failed && entry.skipped?.length
  )?.skipped
  const boxScope = botItemCommentDraftScope(bot, item.uid)
  const subscribeBox = useCallback(
    (listener: () => void) => subscribeToNativeChatComposerDraft(boxScope, listener),
    [boxScope]
  )
  // Words or an attachment alike start a draft.
  const boxEmpty = useSyncExternalStore(subscribeBox, () => {
    const box = readNativeChatComposerDraft(boxScope)
    return box.text.trim() === '' && box.images.length === 0
  })
  const lines = shape.decisions.flatMap((_, index) =>
    !waiting?.answers[index] && !sending?.[index] && !skipping?.includes(index) ? [index] : []
  )
  const open = waiting
    ? lines.map((index) => botItemAskLine(askId, shape, index))
    : oneLine && !pending.some((entry) => entry.intent?.askId === oneLine.eventId)
      ? [oneLine]
      : []
  const target = useBotItemReplyTarget(
    boxScope,
    open,
    boxEmpty,
    botItemWaitsOnNoQuestion(item, asked, eventsRead)
  )

  function submit(
    index: number,
    answer: BotItemHeldAnswer,
    preparation?: BotItemCommentPreparation
  ) {
    if (!asked || asked.answers[index] || sent.get(asked.askId)?.[index] || !answer.words.trim()) {
      return null
    }
    // Keep a floating task open for the remaining questions. Only the last
    // submission should dismiss it, even when another answer is still in flight.
    const post = prepareComment(waiting && lines.length > 1 ? sendComment : send, preparation)
    return sendBotItemLineAnswer(asked, index, answer, (...args) => {
      saveBotItemLineDraft(
        botItemHeldAnswersScope(bot, item.uid, asked.askId),
        asked.shape,
        index,
        answer
      )
      post(...args)
    })
  }
  const steps: BotItemQuestionSteps | null = waiting
    ? {
        askId,
        lines,
        pick: (index, words) =>
          lines.includes(index) ? submit(index, botItemHeldAnswer(words)) : null,
        bind: (index) => {
          if (lines.includes(index)) {
            target.bind(`${askId}:${index}`)
            target.show()
          }
        }
      }
    : null
  const fromBox = useLatestHandler(
    (
      text: string,
      paths: readonly string[],
      replyingTo: string | null,
      skills?: readonly BotItemCommentSkill[],
      preparation?: BotItemCommentPreparation
    ): BotItemHeldAnswersLimit | null => {
      const post = prepareComment(send, preparation)
      const index = waiting
        ? lines.find((at) => replyingTo === `${askId}:${at}`)
        : oneLine && replyingTo === oneLine.id && asked
          ? 0
          : undefined
      if (index !== undefined) {
        const over = submit(index, botItemHeldAnswer(text, paths, skills), preparation)
        if (over) {
          return over
        }
      } else if (oneLine && !asked && replyingTo === oneLine.id) {
        const line = item.question?.decisions?.[0]?.line
        const prompts = item.question?.originalPrompts
        if (line !== undefined && prompts?.[line]) {
          const decisions = prompts.map((question) => ({ question, replies: [] }))
          const over = sendBotItemLineAnswer(
            { askId: oneLine.eventId, shape: { body: '', decisions } },
            line,
            botItemHeldAnswer(text, paths, skills),
            prepareComment(
              (item.question?.decisions?.length ?? 0) > 1 ? sendComment : send,
              preparation
            )
          )
          if (over) {
            return over
          }
        } else {
          post(text, paths, oneLine.eventId, false, skills, undefined, {
            askId: oneLine.eventId,
            shape: NO_ASK,
            answers: []
          })
        }
      } else {
        post(text, paths, undefined, true, skills)
      }
      target.release()
      return null
    }
  )
  const quick = useLatestHandler((text: string) => {
    if (asked && !waiting) {
      const limit = submit(0, botItemHeldAnswer(text))
      if (limit) {
        toast.error(botItemHeldAnswersLimitNotice(t, limit))
      }
    }
  })
  const answerNone = useLatestHandler(() => target.none())
  // Several questions: the line's own edit or Type your answer already bound its line (`steps.bind`).
  const answerWaiting = useLatestHandler(() => {
    if (!waiting && open[0]) {
      target.bind(open[0].id)
    }
  })
  return {
    steps,
    sent,
    failed: botItemSentAnswers(pending.filter((entry) => entry.failed)),
    quick,
    fromBox,
    answerNone,
    answerWaiting,
    waitingLine: target.line,
    replyMark: target
  }
}
