// Needs you item row subtitle and hover card: the row says only the concrete check or actual question,
// since its Decide, Verify or Other group names the kind; the hover card tags it.
import { useTranslate } from '@/i18n/use-translate'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { botItemQuestionLine } from '../../../../../shared/bots/bot-item-ask'
import {
  botItemOwnerActionLabel,
  resolveBotItemOwnerActionFromQuestion
} from '../../../../../shared/bots/bot-item-owner-action'

export function BotItemOwnerActionLine({
  question
}: {
  question: NonNullable<BotItem['question']>
}): React.JSX.Element | null {
  const ownerAction = resolveBotItemOwnerActionFromQuestion(question)
  const line = question.decisions?.[0]?.line
  if (!ownerAction.detail) {
    return null
  }
  return (
    <span
      data-bot-item-owner-action={ownerAction.intent ?? 'legacy'}
      className="block truncate text-xs leading-4 text-muted-foreground"
    >
      {line !== undefined ? `${line + 1}. ` : null}
      {ownerAction.detail}
    </span>
  )
}

/** The row's hover card while it needs you: the title, owner-action tag when known, one line of
 *  the bot's words, then each question line with its quick replies (read-only here). */
export function BotItemQuestionCard({
  title,
  question
}: {
  title: string
  question: NonNullable<BotItem['question']>
}): React.JSX.Element {
  const t = useTranslate()
  const ownerAction = resolveBotItemOwnerActionFromQuestion(question)
  const intentLabel = ownerAction.intent ? botItemOwnerActionLabel(ownerAction.intent, t) : null
  // A host before question lines sends only the words.
  const gist = question.gist ?? botItemQuestionLine(question.text)
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{title}</p>
        {intentLabel ? (
          <span
            data-bot-item-question-intent={ownerAction.intent ?? undefined}
            className="mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-agent-question/6 px-1.5 py-px text-2xs font-medium leading-4 text-agent-question-text"
          >
            <BotItemStatusGlyph status="needs_you" />
            {intentLabel}
          </span>
        ) : null}
      </div>
      {gist ? <p className="mt-1 truncate text-muted-foreground">{gist}</p> : null}
      {question.decisions?.map((decision) => (
        <div key={decision.question} className="mt-2">
          <p className="text-foreground [overflow-wrap:anywhere]">
            {decision.line !== undefined ? `${decision.line + 1}. ` : null}
            {botItemQuestionLine(decision.question)}
          </p>
          {decision.replies.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {decision.replies.map((reply) => (
                <span
                  key={reply.label}
                  className="rounded-[10px] border border-question-option-border px-2 py-0.5 text-[11.5px] leading-4 text-foreground"
                >
                  {reply.label}
                  {reply.recommended ? (
                    <span className="ml-[5px] whitespace-nowrap text-[10.5px] text-muted-foreground">
                      {t('bots.items.ask.recommended', 'Recommended')}
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </>
  )
}
