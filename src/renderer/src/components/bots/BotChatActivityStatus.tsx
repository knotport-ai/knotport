// An open bot chat's status chip under its title, the worker dock's chip in look: shows the
// highest-priority task count with a compact +N chip that glides open on hover/focus/open to reveal
// every status, or renders the chat's single activity line with counterpart faces in the same chip.
import { Fragment, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  chatActivityCounterparts,
  chatActivityText,
  type ChatCounterpart
} from '../../../../shared/bots/bot-chat-activity'
import {
  chatNeedsYouCount,
  chatTaskCounts,
  chatTaskCountSegments,
  chatTaskCountsText,
  type ChatTaskCountSegment
} from '../../../../shared/bots/bot-chat-tasks'
import { ChatActivityDot, ChatCounterpartFace, counterpartKey } from './BotChatActivityLine'
import { BotChatTaskRows } from './BotChatTaskRows'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { botChatTreeWorkerOpen } from './BotChatTreeWorkerRow'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { useChatTaskRuns } from './use-chat-task-runs'
import {
  CHAT_STATUS_CHIP_BUTTON_CLASS,
  CHAT_STATUS_CHIP_CHEVRON_CLASS,
  CHAT_STATUS_CHIP_CLASS,
  CHAT_STATUS_CHIP_DOT_CLASS,
  CHAT_STATUS_CHIP_MARK_CLASS,
  CHAT_STATUS_CHIP_ROW_CLASS
} from '../native-chat/tools/tasks/dock/chat-status-chip'
import './bot-chat-activity-status.css'

/** Track count rises after the first fresh read and clear the pulse when the summary disappears. */
function useNeedsYouArrivals(scope: string, count: number | null, hasSummary: boolean): number {
  const [seen, setSeen] = useState({ scope, count, arrivals: 0 })
  if (seen.scope !== scope) {
    setSeen({ scope, count, arrivals: 0 })
  } else if (seen.count !== count || (!hasSummary && seen.arrivals > 0)) {
    const rose = seen.count !== null && count !== null && count > seen.count
    const arrivals = rose ? seen.arrivals + 1 : seen.arrivals
    setSeen({ scope, count, arrivals: hasSummary ? arrivals : 0 })
  }
  return seen.arrivals
}

function StatusCountSegment({
  segment,
  primary = false,
  arrivals = 0
}: {
  segment: ChatTaskCountSegment
  primary?: boolean
  arrivals?: number
}): React.JSX.Element {
  return (
    <span data-bot-chat-activity-segment="" data-primary={primary ? 'true' : undefined}>
      <span aria-hidden className={CHAT_STATUS_CHIP_MARK_CLASS}>
        <span
          key={arrivals}
          data-bot-chat-activity-dot={segment.kind}
          data-arrived={arrivals > 0 ? 'true' : undefined}
          className={segment.kind === 'running' ? CHAT_STATUS_CHIP_DOT_CLASS : 'inline-flex'}
        >
          {segment.kind !== 'running' ? (
            <BotItemStatusGlyph
              status={segment.kind === 'needs-you' ? 'needs_you' : segment.kind}
            />
          ) : null}
        </span>
      </span>
      <span
        data-bot-chat-activity-label={segment.kind}
        className={primary ? 'min-w-0 truncate' : undefined}
      >
        {segment.label}
      </span>
    </span>
  )
}

export function BotChatActivityStatus({
  bot,
  sessionId,
  hasHomeBanner = false
}: {
  bot: Bot
  sessionId: string
  /** True when BotHomeBanner occupies the centered title slot (Home Chat). */
  hasHomeBanner?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { chats, landed } = useBotOwnChatTree(bot)
  // A /clear moved the chat to a new session; its row keeps the first one's id.
  const chat = chats.find(
    (entry) => entry.chatId === sessionId || entry.liveSessionId === sessionId
  )
  const activity = chat?.activity
  const counts = chat ? chatTaskCounts(chat) : null
  // A kept tree can paint the pill; only a fresh read sets the count new work is measured from.
  const arrivals = useNeedsYouArrivals(
    `${botRefKey(bot)}\u0000${chat?.chatId ?? ''}`,
    landed && chat ? (counts?.needsYou ?? chatNeedsYouCount(chat)) : null,
    counts !== null
  )
  const runs = useChatTaskRuns(bot, chat ?? null)
  if (!chat) {
    return null
  }
  const placement = hasHomeBanner ? 'leading' : 'centered'
  // When Home Chat renders BotHomeBanner centered (>264px wide), clamp the leading pill clear of it.
  const containerClass = hasHomeBanner
    ? '@min-[265px]/bot-chat-pane:max-w-[calc(50%-8.5rem)]'
    : undefined

  const segments = counts ? chatTaskCountSegments(t, counts) : []
  if (counts && segments.length > 0) {
    const [primary, ...secondary] = segments
    const otherCount = secondary.reduce((sum, segment) => sum + segment.count, 0)
    const fullLabel = chatTaskCountsText(t, counts)
    const live = (chat.tasks ?? []).some((task) => runs.runOf(task).kind === 'running')
    return (
      <div data-bot-chat-activity="" data-placement={placement} className={containerClass}>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <div data-bot-chat-activity-chip="" className={CHAT_STATUS_CHIP_CLASS}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-bot-chat-activity-pill=""
                  data-expanded={open ? 'true' : 'false'}
                  data-live={live ? 'true' : undefined}
                  aria-label={fullLabel}
                  className={cn(CHAT_STATUS_CHIP_BUTTON_CLASS, open && 'bg-accent')}
                >
                  <span data-bot-chat-activity-counts="">
                    <StatusCountSegment
                      segment={primary}
                      primary
                      arrivals={primary.kind === 'needs-you' ? arrivals : 0}
                    />
                    {secondary.length > 0 ? (
                      <>
                        <span aria-hidden data-bot-chat-activity-more="">
                          <span data-bot-chat-activity-more-inner="">
                            <span data-bot-chat-activity-more-badge="">+{otherCount}</span>
                          </span>
                        </span>
                        <span data-bot-chat-activity-extra="">
                          <span data-bot-chat-activity-extra-inner="">
                            <span data-bot-chat-activity-extra-row="">
                              {secondary.map((segment) => (
                                <Fragment key={segment.kind}>
                                  <span aria-hidden data-bot-chat-activity-sep="">
                                    ·
                                  </span>
                                  <StatusCountSegment segment={segment} />
                                </Fragment>
                              ))}
                            </span>
                          </span>
                        </span>
                      </>
                    ) : null}
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(CHAT_STATUS_CHIP_CHEVRON_CLASS, open && 'rotate-180')}
                  />
                </button>
              </PopoverTrigger>
            </div>
          </PopoverAnchor>
          <PopoverContent
            align={hasHomeBanner ? 'start' : 'center'}
            sideOffset={6}
            collisionPadding={8}
            // No fade or zoom: the glass fading over the transcript showed its text through the rows.
            className="w-80 max-w-[calc(100vw-1rem)] data-[state=closed]:animate-none data-[state=open]:animate-none"
          >
            <BotChatTaskRows bot={bot} chat={chat} onOpenChat={() => {}} className="p-1.5" />
          </PopoverContent>
        </Popover>
      </div>
    )
  }
  if (!activity || activity.kind === 'idle') {
    return null
  }
  const counterparts = chatActivityCounterparts(activity)
  return (
    <div data-bot-chat-activity="" data-placement={placement} className={containerClass}>
      <div data-bot-chat-activity-chip="" className={CHAT_STATUS_CHIP_CLASS}>
        <div
          data-bot-chat-activity-pill=""
          data-interactive="false"
          className={CHAT_STATUS_CHIP_ROW_CLASS}
        >
          <span aria-hidden className={CHAT_STATUS_CHIP_MARK_CLASS}>
            <ChatActivityDot kind={activity.kind} className="size-2" />
          </span>
          <span className="min-w-0 truncate">{chatActivityText(t, activity)}</span>
          {counterparts.length > 0 ? (
            <span className="flex shrink-0 items-center gap-0.5">
              {counterparts.map((counterpart) => (
                <CounterpartFace
                  key={counterpartKey(counterpart)}
                  bot={bot}
                  chat={chat}
                  counterpart={counterpart}
                />
              ))}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function CounterpartFace({
  bot,
  chat,
  counterpart
}: {
  bot: Bot
  chat: BotChatTreeChat
  counterpart: ChatCounterpart
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const open = counterpartOpen(bot, chat, counterpart, bots)
  const name =
    counterpart.kind === 'worker'
      ? counterpart.title || t('bots.activity.worker', 'Worker')
      : counterpart.name
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={name}
          disabled={!open}
          onClick={(event) => {
            event.stopPropagation()
            open?.()
          }}
          className="flex size-4 items-center justify-center rounded-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:hover:bg-transparent"
        >
          <ChatCounterpartFace counterpart={counterpart} hostId={bot.hostId} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4} collisionPadding={8} wrap="normal">
        <span className="line-clamp-4">{name}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/** A worker opens where it runs and a bot its Home Chat; a person has nothing here to open. */
function counterpartOpen(
  bot: Bot,
  chat: BotChatTreeChat,
  counterpart: ChatCounterpart,
  bots: readonly Bot[]
): (() => void) | undefined {
  if (counterpart.kind === 'worker') {
    const worker = chat.running.find((entry) => entry.key === counterpart.key)
    return worker ? botChatTreeWorkerOpen(bot, worker) : undefined
  }
  if (counterpart.kind === 'bot') {
    const other = bots.find(
      (entry) => entry.id === counterpart.botId && entry.hostId === bot.hostId
    )
    return other ? () => void openBotHomeTab(other) : undefined
  }
  return undefined
}
