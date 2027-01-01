import type { Bot } from '../../../../../shared/bot-types'
import { isViewerOwnerActor } from './BotItemActivityCard'
// All open lines are actionable. Keep unacknowledged sends on their original ask.
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import {
  botItemAnswer,
  botItemUnsentAnswers
} from '../../../../../shared/bots/bot-item-answer-lines'
import { botItemHeldAnswersComment } from '../../../../../shared/bots/bot-item-held-answers'
import {
  botItemShownAskEnd,
  type BotItemAskEnd
} from '../../../../../shared/bots/bot-item-question-answers'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { BotItemDismissButton } from './BotItemDismissButton'
import { BOT_ITEM_TEXT, BotItemMarkdown } from './BotItemMarkdown'
import { BotItemNumberedQuestion } from './BotItemNumberedQuestion'
import { BotItemAnswerLine, BotItemQuestionStep } from './BotItemQuestionStep'
import { BOT_ITEM_OPEN_QUESTION_BLOCK, BOT_ITEM_OPEN_QUESTION_TEXT } from './BotItemQuickReplyRows'
import { BotItemHeldAnswerAttachments, botItemShownAnswer } from './BotItemFoldedAnswer'
import { saveBotItemLineDraft, useBotItemHeldAnswers } from './bot-item-held-answers'
import type { BotItemQuickReplyActions } from './use-bot-item-question-steps'

const NO_ANSWERS: readonly (BotItemEvent | null)[] = []
const NO_HELD_SCOPE = 'bot-item-answers:none'

export function BotItemQuestionLines({
  shape,
  bot,
  attachments,
  askId,
  heldScope,
  waiting,
  answers = NO_ANSWERS,
  byOrder,
  ended = null,
  onShowLive,
  actions
}: {
  bot?: Bot
  attachments?: React.ReactNode
  shape: BotItemQuestionShape
  /** The ask's event id. */
  askId: string
  /** Where this ask's held answers live on this device, for an ask of several questions. */
  heldScope?: string
  /** The item waits on this question now. */
  waiting: boolean
  /** Per line, the owner comment that answered it. */
  answers?: readonly (BotItemEvent | null)[]
  /** Per line, answered only by a comment naming no line: that comment shows as itself. */
  byOrder?: readonly boolean[]
  /** Why its open lines take no answer: a later ask replaced them, or the owner skipped them. */
  ended?: BotItemAskEnd | null
  /** Replaced: shows the ask that waits now. */
  onShowLive?: () => void
  /** While it waits, what its quick replies do; absent where the item takes no comment. */
  actions?: BotItemQuickReplyActions
}): React.JSX.Element {
  const t = useTranslate()
  const steps = actions?.steps?.askId === askId ? actions.steps : null
  const several = shape.decisions.length > 1
  // Answers held for an ask the agent no longer waits on (it asked again): its draft, until sent.
  const stored = useBotItemHeldAnswers(heldScope ?? NO_HELD_SCOPE, shape)
  // Its sends on their way: shown on their lines until the host's read has them.
  const failed = actions?.failed?.get(askId)
  const sent = actions?.sent?.get(askId) ?? null
  const lines = shape.decisions.map((_, index) => {
    // A comment that named no line shows as itself.
    const answer =
      steps?.lines.includes(index) || (several && byOrder?.[index]) ? null : answers[index]
    if (answer) {
      const read = botItemAnswer(shape, index, answer.data)
      return read && { words: read.words, markdown: !read.picked }
    }
    const words = sent?.[index]
    return words ? { words, markdown: false } : null
  })
  const answered = lines.map((line) => line?.words ?? null)
  const spacing = shape.body.trim() ? 'mt-2.5' : undefined
  // A line answered meanwhile shows its answer; its held one is not put back in the box.
  const unsentHeld = botItemUnsentAnswers(stored.held, answered)
  const unsent = !waiting && heldScope && unsentHeld.some(Boolean) ? unsentHeld : null
  const shownEnd = botItemShownAskEnd(ended, answered)
  const isOpen = (index: number): boolean => waiting && !answers[index] && !answered[index]
  // Dismiss ends the whole ask, so it shows once: on its last open line.
  const lastOpen = shape.decisions.findLastIndex((_, index) => isOpen(index))
  return (
    <div data-bot-item-question={waiting ? 'waiting' : 'closed'} className={spacing}>
      <div className={several ? 'space-y-1.5' : 'space-y-3'}>
        {shape.decisions.map((decision, index) => {
          const words = answered[index]
          // Each line waits until its own reply; the agent stops waiting when it asks again or the item closes.
          const open = isOpen(index)
          const onDismiss = index === lastOpen ? actions?.dismiss : undefined
          // Older drafts with files or skills need the full composer. Don't
          // overwrite those attachments with the inline text-only field.
          const draft = stored.held[index]
          const needsBox =
            draft && (draft.images.length || draft.skills.length || !decision.replies.length)
          const held = open && needsBox ? draft : unsent?.[index]
          if (words) {
            return (
              <BotItemAnswerLine
                key={decision.question}
                question={decision.question}
                words={
                  sent?.[index] && !answers[index]
                    ? failed?.[index]
                      ? `${words} · ${t('bots.items.ask.notSentYet', 'not sent yet')}`
                      : `${words} · ${t('bots.items.ask.sending', 'Sending…')}`
                    : words
                }
                confirmed={!!answers[index]}
                viewer={!!bot && !!answers[index] && isViewerOwnerActor(bot, answers[index].actor)}
                markdown={lines[index]?.markdown}
              />
            )
          }
          if (held && actions && heldScope) {
            const shown = botItemShownAnswer(held)
            return (
              <div key={decision.question}>
                <BotItemAnswerLine
                  question={decision.question}
                  words={shown.words}
                  // Not sent: into the box, its files and skills too, to send as a comment.
                  onClick={() => {
                    if (!unsent) {
                      steps?.bind(index)
                      if (actions.restore(held)) {
                        saveBotItemLineDraft(heldScope, shape, index, null)
                      }
                      return
                    }
                    const { text, paths, skills } = botItemHeldAnswersComment(shape, unsent)
                    // Held until the box's draft is saved, so a reload can't lose them.
                    if (actions.restore({ words: text, images: paths, skills }, true)) {
                      stored.hold(stored.held.map((entry, index) => (sent?.[index] ? entry : null)))
                    }
                  }}
                />
                <BotItemHeldAnswerAttachments images={shown.images} files={shown.files} />
              </div>
            )
          }
          // A single open-ended question (no predefined options) is answered directly in the
          // bottom composer rather than duplicating a "Your answer…" button inside the card.
          // Multi-question asks keep per-line controls so each line can be targeted individually.
          const showControls = open && Boolean(actions) && (several || decision.replies.length > 0)
          return (
            // A decision's question is unique within its ask.
            <div key={decision.question}>
              <BotItemNumberedQuestion
                number={several ? index + 1 : null}
                className={cn(
                  // The Markdown sizes only its own words; the number beside them needs the same.
                  BOT_ITEM_TEXT,
                  open
                    ? showControls
                      ? BOT_ITEM_OPEN_QUESTION_TEXT
                      : 'font-semibold [&_p]:font-semibold'
                    : 'font-medium text-muted-foreground [&_*]:text-muted-foreground [&_p]:font-medium'
                )}
              >
                <BotItemMarkdown text={decision.question} />
              </BotItemNumberedQuestion>
              {index === 0 && attachments ? (
                <div className={showControls ? 'mt-2 mb-3.5' : undefined}>{attachments}</div>
              ) : null}
              {showControls && actions ? (
                <div className={BOT_ITEM_OPEN_QUESTION_BLOCK}>
                  <BotItemQuestionStep
                    key={askId}
                    index={index}
                    decision={decision}
                    actions={{ ...actions, steps }}
                    draft={stored.held[index]}
                    onDismiss={onDismiss}
                    save={(draft) => {
                      if (heldScope) {
                        saveBotItemLineDraft(heldScope, shape, index, draft)
                      } else {
                        stored.hold(stored.held.map((held, at) => (at === index ? draft : held)))
                      }
                    }}
                  />
                </div>
              ) : onDismiss ? (
                <div className="mt-1.5 flex justify-end">
                  <BotItemDismissButton onDismiss={onDismiss} />
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      {shownEnd === 'replaced' && onShowLive ? (
        <button
          type="button"
          className="mt-1.5 block rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={onShowLive}
        >
          {t('bots.items.ask.replacedByNewer', 'Replaced by a newer question')}
        </button>
      ) : shownEnd ? (
        <div className="mt-1.5 text-xs text-muted-foreground">
          {shownEnd === 'skipped'
            ? t('bots.items.ask.skipped', 'Skipped')
            : t('bots.items.ask.replacedByNewer', 'Replaced by a newer question')}
        </div>
      ) : null}
    </div>
  )
}
