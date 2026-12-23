import { useTranslate } from '@/i18n/use-translate'
import type { BotRef } from '@/lib/bot-hosts'
import { basename } from '@/lib/path'
import type { BotItem, BotItemStatus } from '../../../../../shared/bots/bot-items'
import {
  botItemHostWaitingAsk,
  botItemWaitingAsk
} from '../../../../../shared/bots/bot-item-question-answers'
import { botItemQuestionLine, botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import {
  botItemOwnerActionLabel,
  resolveBotItemOwnerActionFromQuestion,
  type BotItemOwnerActionKind
} from '../../../../../shared/bots/bot-item-owner-action'
import { projectDecisionItem, decisionAnswer } from '../../../../../shared/bots/bot-decision-state'
import {
  isAbsoluteChatPath,
  nativeChatTextAttachmentParts
} from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { botItemStatusName } from './bot-item-status-name'
import { useBotItemView } from './use-bot-item-view'
import { useDecisionWrites } from './decision-writes'
import { botItemLastRead } from './use-bot-items'
import type { BotItemDeliveryRevisionMark } from '../../../../../shared/bots/bot-item-delivery-revision'
import { BotItemDeliveryMark } from './BotItemDeliveryMark'

export function decisionText(text: string): string {
  return nativeChatTextAttachmentParts(text, true, isAbsoluteChatPath)
    .map((part) => (part.path ? basename(part.path) : part.text))
    .join('')
    .trim()
}

export function useLiveDecision(bot: BotRef, uid: string, askId?: string, listed?: BotItem) {
  const writes = useDecisionWrites(bot)
  const view = useBotItemView(bot, uid, listed ?? botItemLastRead(bot, uid) ?? undefined, true)
  const source = listed && (!view.item || listed.version > view.item.version) ? listed : view.item
  const host = view.deleted ? null : source
  const waiting =
    host &&
    host.status !== 'done' &&
    host.status !== 'canceled' &&
    host.waitingAsk &&
    host.waitingAsk !== host.question?.eventId
      ? botItemWaitingAsk(host, view.events)
      : null
  const event = waiting && view.events.find((row) => row.id === waiting.askId)
  const item =
    host &&
    projectDecisionItem(
      waiting && event
        ? {
            ...host,
            status: 'needs_you',
            question: botItemQuestionView(
              event.id,
              event.data,
              waiting.answers.flatMap((answer, index) => (answer ? [] : [index]))
            )
          }
        : host,
      writes
    )
  const q = item?.status === 'needs_you' ? item.question : null
  const active = host && botItemHostWaitingAsk(host)
  const answerId = active ?? askId
  const optimistic = writes
    .filter((w) => w.uid === uid && (!answerId || w.askId === answerId))
    .map((w) => w.words)
    .join(' · ')
  const answer = item && !q ? decisionAnswer(item, view.events, answerId) || optimistic : ''
  const ownerAction = q ? resolveBotItemOwnerActionFromQuestion(q) : null
  return {
    item,
    question: q,
    answer: decisionText(answer),
    /** The item's events as its live read has them; empty until it lands. */
    events: view.events,
    intent: ownerAction?.intent ?? null,
    /** A delivery for the owner's acceptance: its label and its Accept differ. */
    delivery: ownerAction?.delivery === true,
    /** The delivery's revision and how far its work got, from hosts that record them. */
    revision: ownerAction?.delivery ? (q?.revision ?? null) : null,
    unavailable: view.deleted || (!host && view.failed)
  }
}

export function BotDecisionLabel({
  status,
  intent,
  delivery = false,
  revision = null,
  number
}: {
  status: BotItemStatus
  intent?: BotItemOwnerActionKind | null
  /** A delivery for the owner's acceptance. */
  delivery?: boolean
  /** That delivery's revision and maturity, shown quietly after the label. */
  revision?: BotItemDeliveryRevisionMark | null
  number?: number
}) {
  const t = useTranslate()
  const label =
    status === 'working'
      ? t('bots.items.decision.processing', 'Processing')
      : status === 'needs_you' && intent
        ? botItemOwnerActionLabel(intent, t, delivery)
        : botItemStatusName(status, t)
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium leading-[1.42] text-muted-foreground"
      data-decision-status={status}
    >
      <BotItemStatusGlyph status={status} size="menu" neutral={status !== 'needs_you'} />
      <span className={status === 'needs_you' ? 'text-agent-question-text' : undefined}>
        {label}
      </span>
      {number !== undefined ? (
        <span className="shrink-0 whitespace-nowrap font-normal text-muted-foreground">
          #{number}
        </span>
      ) : null}
      {status === 'needs_you' && delivery && revision ? (
        <BotItemDeliveryMark revision={revision} />
      ) : null}
    </div>
  )
}

export function BotDecisionSummary({ answer }: { answer: string }) {
  const t = useTranslate()
  return (
    <>
      {t('bots.items.decision.yourDecision', 'Your decision: {{answer}}', {
        answer: botItemQuestionLine(answer)
      })}
    </>
  )
}
