// Knotport's check-back on an idle item: an instruction written to wake the bot, so Activity shows one
// quiet line like its other events, which opens to the whole instruction. It stays a comment to a jump
// or a screen reader: the same event id, focus target and article.
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { botItemActorName } from '../../../../../shared/bots/bot-item-actor-name'
import {
  NativeChatMessageTimestamp,
  useNativeChatMessageTimeLabel
} from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { BotItemActorAvatar } from './BotItemActivityCard'
import { BOT_ITEM_ACTOR } from './BotItemEventCard'
import { BotItemMarkdown } from './BotItemMarkdown'
import { BOT_ITEM_COMMENT_ATTRIBUTE } from './bot-item-comment-reveal'

export function BotItemCheckBackRow({
  bot,
  item,
  event
}: {
  bot: Bot
  item: BotItem
  event: BotItemEvent
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const fullTime = useNativeChatMessageTimeLabel(event.at)
  const summary = t('bots.items.activity.checkedBack', 'checked back with the bot')
  const name = botItemActorName(event, item, t)
  const sentence = `${name} ${summary}`
  return (
    <div
      {...{ [BOT_ITEM_COMMENT_ATTRIBUTE]: event.id }}
      data-item-activity-check-back=""
      tabIndex={-1}
      role="article"
      aria-label={t('bots.items.activity.commentLabel', '{{name}}, {{time}}', {
        name: sentence,
        time: fullTime ?? ''
      })}
      className="relative rounded-md text-xs leading-[18px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
        className="group/check-back flex w-full min-w-0 items-start gap-x-2 rounded-md px-3 py-1 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {/* Opaque at rest so the Activity rail never shows through the mark. */}
        <span className="flex h-5 w-5 shrink-0 items-center justify-center bg-[var(--bot-item-surface,var(--sidebar))] group-hover/check-back:bg-transparent">
          <BotItemActorAvatar bot={bot} actor={event.actor} name={name} />
        </span>
        {/* The time moves under the sentence only where both don't fit on the line. */}
        <span className="flex min-w-0 flex-1 flex-wrap gap-x-2 pt-px">
          <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">
            <b className={BOT_ITEM_ACTOR}>{name}</b> {summary}
            <ChevronRight
              aria-hidden
              className={cn(
                'ml-1 inline-block size-3 align-[-1.5px] opacity-60 transition-[transform,opacity] duration-150 group-hover/check-back:opacity-100 group-focus-visible/check-back:opacity-100 motion-reduce:transition-none',
                open && 'rotate-90'
              )}
            />
          </span>
          <NativeChatMessageTimestamp
            timestamp={event.at}
            className="shrink-0 text-2xs leading-[18px] text-muted-foreground"
          />
        </span>
      </button>
      {open ? (
        <div id={panelId} role="region" aria-label={sentence} className="pt-0.5 pr-3 pb-1.5 pl-10">
          <BotItemMarkdown
            text={typeof event.data.text === 'string' ? event.data.text : ''}
            className="text-xs leading-[1.45] text-muted-foreground"
          />
        </div>
      ) : null}
    </div>
  )
}
