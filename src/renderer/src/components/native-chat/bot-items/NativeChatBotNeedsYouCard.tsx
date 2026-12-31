import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey, useStableBotRef } from '@/lib/bot-hosts'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { botTakesDismiss, dismissBotItems } from '@/components/bots/items/bot-item-bulk-writes'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import {
  BotDecisionLabel,
  BotDecisionSummary,
  useLiveDecision
} from '@/components/bots/items/BotDecision'
import { decisionText } from '../../../../../shared/bots/bot-decision-text'
import { useRevealedBotItemUid } from '@/lib/agent-session/open/bot-link-item-target'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { decisionOutcome } from '../../../../../shared/bots/bot-decision-state'
import type { NativeChatBotAskedItem } from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import {
  reportNativeChatAskAnswered,
  verifyNativeChatAskAnswered
} from './use-native-chat-ask-answered'
import { useNativeChatAskedBot } from './use-native-chat-asked-bot'

export function NativeChatBotNeedsYouCards({
  items
}: {
  items: readonly NativeChatBotAskedItem[]
}): React.JSX.Element | null {
  const revealed = useRevealedBotItemUid(useNativeChatVisualOwner()?.sessionId)
  const botOf = useNativeChatAskedBot()
  if (!botOf(undefined)) {
    return null
  }
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => {
        const bot = botOf(item.ownerId)
        return bot ? (
          <NativeChatBotNeedsYouCard
            key={`${botRefKey(bot)}\0${item.uid}`}
            bot={bot}
            item={item}
            revealed={revealed}
          />
        ) : null
      })}
    </div>
  )
}

export function NativeChatBotNeedsYouCard({
  bot,
  item: anchor,
  revealed
}: {
  bot: Bot
  item: NativeChatBotAskedItem
  revealed?: string | null
}) {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const { item, question, answer, events, intent, delivery, revision, unavailable } =
    useLiveDecision(bot, anchor.uid, anchor.questionId)
  const status = item?.status
  const ref = useStableBotRef(bot)
  const { uid, questionId } = anchor
  // While the item waits on the owner again the card shows that question, so it stays a card.
  const outcome =
    item !== null && status !== 'needs_you' && questionId !== undefined
      ? decisionOutcome(item, events, questionId)
      : null
  // The card reads the item's newest events; an older ask is read back to.
  const askUnread = events.length > 0 && !events.some(({ id }) => id === questionId)
  const version = item?.version
  useEffect(() => {
    if (questionId === undefined) {
      return
    }
    if (outcome === 'answered') {
      reportNativeChatAskAnswered(ref, { uid, questionId })
    } else if (outcome === 'unknown' && askUnread) {
      verifyNativeChatAskAnswered(ref, { uid, questionId }, `version ${version}`)
    }
  }, [askUnread, outcome, questionId, ref, uid, version])
  const dismissLabel = t('bots.items.dismiss.action', 'Dismiss')
  const dismiss = (): void => {
    void dismissBotItems(bot, [uid], question ? { [uid]: question.eventId } : {}).catch(
      (error: unknown) => toast.error(botErrorMessage(error))
    )
  }
  const open = status === 'needs_you'
  const done = status === 'done' || status === 'canceled'
  const prompts = question?.decisions?.map((d) => d.question).join('\n')
  const title = decisionText(prompts || question?.text || anchor.question || item?.title || '')
  const detail = decisionText(
    (done ? item?.closeNote : null) || question?.gist || item?.title || anchor.title || ''
  )
  const showAnswer = !!answer && !open && !(done && item?.closeNote)
  return (
    <section
      data-bot-decision={anchor.uid}
      data-bot-needs-you={open ? '' : undefined}
      data-revealed-bot-item={anchor.uid === revealed ? '' : undefined}
      className={cn(
        // Sized like the chat around it: the question in chat text, the rest in the one-line rows' step.
        'group/decision flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-3 py-2.5 text-chat-foreground-strong',
        open
          ? 'bg-agent-question/7'
          : done
            ? 'bg-[#f8f8f8] dark:bg-[#272727]'
            : 'bg-[#f1f1f1] dark:bg-[#303030]'
      )}
    >
      <div className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
        {status ? (
          <BotDecisionLabel
            status={status}
            number={item.number}
            intent={intent ?? anchor.intent}
            delivery={delivery}
            revision={revision}
          />
        ) : null}
        <p
          data-decision-heading=""
          className={cn(
            'mt-0.5 whitespace-pre-line text-sm font-medium',
            done && 'text-muted-foreground',
            !expanded && !prompts && 'line-clamp-2'
          )}
        >
          {title}
        </p>
        {showAnswer || (detail && detail !== title) ? (
          <p
            className={cn(
              'mt-0.5 text-xs leading-normal text-muted-foreground',
              !expanded && 'line-clamp-2'
            )}
          >
            {showAnswer ? <BotDecisionSummary answer={answer} /> : detail}
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex items-center gap-1 text-xs font-medium">
        {open && !unavailable && botTakesDismiss(bot) ? (
          // First, its place kept while hidden: Review stays on the cards' right edge.
          <button
            type="button"
            aria-label={dismissLabel}
            title={t('bots.items.dismiss.hint', 'Clears it without notifying the bot')}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/decision:opacity-100 [@media(hover:none)]:opacity-100"
            onClick={dismiss}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
        {open ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={t('bots.items.decision.details', 'Decision details')}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5"
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown className={cn('size-3.5', expanded && 'rotate-180')} aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          disabled={unavailable}
          onClick={() => openBotItem(bot, anchor.uid)}
          className={cn(
            'inline-flex h-6 items-center gap-0.5 rounded-md pr-1.5 pl-2',
            open
              ? 'bg-foreground text-background hover:bg-foreground/85'
              : 'text-muted-foreground hover:bg-foreground/5'
          )}
        >
          {unavailable
            ? t('sharedTask.unavailable', 'Task unavailable')
            : open
              ? t('sharedTask.review', 'Review')
              : t('bots.items.decision.view', 'View')}
          <ChevronRight className="size-3.5" aria-hidden />
        </button>
      </div>
      {open && item && expanded ? (
        <p className="w-full whitespace-pre-line text-xs leading-normal [overflow-wrap:anywhere]">
          {decisionText(item.title !== detail ? item.title : question?.text || anchor.question)}
        </p>
      ) : null}
    </section>
  )
}
