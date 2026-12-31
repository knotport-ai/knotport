import type { BotRef } from '@/lib/bot-hosts'
import { BotDecisionLabel, BotDecisionSummary, useLiveDecision } from './BotDecision'
import { decisionText } from '../../../../../shared/bots/bot-decision-text'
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
import { botItemOwnerActionRow } from '../../../../../shared/bots/bot-item-owner-action-row'
import { BotItemDeliveryMark } from './BotItemDeliveryMark'

export function BotItemOwnerActionLine({
  question
}: {
  question: NonNullable<BotItem['question']>
}): React.JSX.Element | null {
  const { detail, intent, line } = botItemOwnerActionRow(question)
  if (!detail) {
    return null
  }
  return (
    <span
      data-bot-item-owner-action={intent ?? 'legacy'}
      className="block truncate text-xs leading-4 text-muted-foreground"
    >
      {line !== undefined ? `${line + 1}. ` : null}
      {detail}
    </span>
  )
}

/** The row's hover card while it needs you: the 13px title, owner-action tag when known, one 12px line
 *  of the bot's words, then each question line with its quick replies (read-only here). */
export function BotItemQuestionCard({
  title,
  question,
  number
}: {
  number?: number
  title: string
  question: NonNullable<BotItem['question']>
}): React.JSX.Element {
  const t = useTranslate()
  const ownerAction = resolveBotItemOwnerActionFromQuestion(question)
  const intentLabel = ownerAction.intent
    ? botItemOwnerActionLabel(ownerAction.intent, t, ownerAction.delivery === true)
    : null
  // A host before question lines sends only the words.
  const gist = question.gist ?? botItemQuestionLine(question.text)
  return (
    <>
      <div className="flex flex-col-reverse items-start gap-1.5">
        <p className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
          {title}
        </p>
        {intentLabel ? (
          <span
            data-bot-item-question-intent={ownerAction.intent ?? undefined}
            data-bot-item-question-delivery={ownerAction.delivery ? 'true' : undefined}
            className="inline-flex items-center gap-1.5 text-xs font-medium leading-[17px] text-agent-question-text"
          >
            <BotItemStatusGlyph status="needs_you" />
            {intentLabel}
            {number !== undefined ? (
              <span className="font-normal text-muted-foreground">#{number}</span>
            ) : null}
            {ownerAction.delivery && question.revision ? (
              <BotItemDeliveryMark revision={question.revision} />
            ) : null}
          </span>
        ) : null}
      </div>
      {gist ? (
        <p className="mt-1 line-clamp-2 text-xs leading-normal text-muted-foreground">
          {decisionText(gist)}
        </p>
      ) : null}
      {question.decisions?.map((decision) => (
        <div key={decision.question} className="mt-2">
          <p className="text-foreground [overflow-wrap:anywhere]">
            {decision.line !== undefined ? `${decision.line + 1}. ` : null}
            {decisionText(botItemQuestionLine(decision.question))}
          </p>
          {decision.replies.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {decision.replies.map((reply) => (
                <span
                  key={reply.label}
                  className="rounded-[10px] bg-surface-peek-chip px-2 py-0.5 text-xs leading-4 text-foreground"
                >
                  {decisionText(reply.label)}
                  {reply.recommended ? (
                    <span className="ml-[5px] whitespace-nowrap text-xs text-muted-foreground">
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

export function BotItemDecisionPreview({ bot, item: listed }: { bot: BotRef; item: BotItem }) {
  const { item, question, answer } = useLiveDecision(
    bot,
    listed.uid,
    listed.question?.eventId,
    listed
  )
  if (!item) {
    return null
  }
  if (question) {
    return <BotItemQuestionCard title={item.title} number={item.number} question={question} />
  }
  return (
    <div className="space-y-1.5">
      <BotDecisionLabel status={item.status} number={item.number} />
      <p className="text-sm font-medium text-foreground">{item.title}</p>
      {item.closeNote || answer ? (
        <p className="line-clamp-3 text-xs leading-normal text-muted-foreground">
          {item.closeNote ? decisionText(item.closeNote) : <BotDecisionSummary answer={answer} />}
        </p>
      ) : null}
    </div>
  )
}
