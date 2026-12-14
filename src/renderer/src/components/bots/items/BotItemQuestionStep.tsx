import { toast } from 'sonner'
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  botItemPicksText,
  botItemQuestionLine,
  botItemSplitMultiAnswer,
  type BotItemDecision
} from '../../../../../shared/bots/bot-item-ask'
import type { BotItemHeldAnswer } from '../../../../../shared/bots/bot-item-held-answers'
import { botItemHeldAnswersLimitNotice } from './bot-item-held-answers'
import { BotItemMarkdown } from './BotItemMarkdown'
import { BotItemQuickReplyRows } from './BotItemQuickReplyRows'
import type { BotItemQuickReplyActions } from './use-bot-item-question-steps'

/** An answer's Markdown on its line: its first paragraph runs on after the arrow. */
const ANSWER_MARKDOWN = 'contents text-foreground/72 [&>p:first-child]:inline'

/** "Question → answer", muted: an answered line, its own words drawn as a comment is (`markdown`), or
 *  answers held for an ask the agent no longer waits on ("not sent yet"), which go into the comment
 *  box on click. */
export function BotItemAnswerLine({
  question,
  words,
  markdown,
  onClick
}: {
  question: string
  words: string
  markdown?: boolean
  onClick?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const line = 'block w-full text-left text-[13px] leading-[19px] text-muted-foreground'
  const lead = `${botItemQuestionLine(question)} → `
  const answerClass = 'text-foreground/72 [overflow-wrap:anywhere]'
  return onClick ? (
    <button
      type="button"
      className={cn(
        line,
        'rounded-sm outline-none hover:[&>span]:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50'
      )}
      onClick={onClick}
    >
      {lead}
      <span className={answerClass}>{words}</span>
      {' · '}
      {t('bots.items.ask.notSentYet', 'not sent yet')}
    </button>
  ) : (
    <div className={line}>
      {lead}
      {markdown ? (
        <BotItemMarkdown text={words} className={ANSWER_MARKDOWN} />
      ) : (
        <span className={cn(answerClass, 'whitespace-pre-line')}>{words}</span>
      )}
    </div>
  )
}

// Each question owns its inline edits. The reply target is set explicitly when
// moving to the attachment-capable composer, including on a later question.
export function BotItemQuestionStep({
  decision,
  index,
  actions,
  draft,
  save
}: {
  decision: BotItemDecision
  index: number
  actions: BotItemQuickReplyActions
  draft?: BotItemHeldAnswer | null
  save: (draft: BotItemHeldAnswer | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const steps = actions.steps
  const { question, replies, multi } = decision
  const [selection, setSelection] = useState(() =>
    botItemSplitMultiAnswer(replies, draft?.words ?? '')
  )
  const change = (other: string, labels = selection.labels) => {
    if (multi) {
      setSelection({ labels, other })
    }
    const words = multi ? botItemPicksText(replies, labels, other) : other
    save(words ? { words, images: [], skills: [] } : null)
  }
  const submit = (words: string) => {
    if (!steps) {
      actions.send(words)
      return
    }
    const limit = steps.pick(index, words)
    if (limit) {
      toast.error(botItemHeldAnswersLimitNotice(t, limit))
    }
  }
  return (
    <BotItemQuickReplyRows
      question={question}
      quickReplies={replies}
      multi={multi === true}
      onPick={(reply, edit) => {
        if (edit) {
          steps?.bind(index)
          actions.edit(reply.label)
        } else {
          submit(reply.label)
        }
      }}
      checked={multi ? selection.labels : undefined}
      onCheckedChange={
        multi ? (update) => change(selection.other, new Set(update(selection.labels))) : undefined
      }
      other={multi ? selection.other : (draft?.words ?? '')}
      onOtherChange={(words) => change(words)}
      onOther={submit}
      onAnswerInBox={(words) => {
        steps?.bind(index)
        actions.type(words)
      }}
    />
  )
}
