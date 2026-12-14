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
  chatLiveNeedsYouCount,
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

/** Track rises after the first fresh read. An incomplete read can still report live prompts. */
function useNeedsYouArrivals(
  scope: string,
  liveCount: number | null,
  itemCount: number | null,
  hasSummary: boolean
): number {
  const [seen, setSeen] = useState({ scope, liveCount, itemCount, hasSummary, arrivals: 0 })
  const knownItems = itemCount ?? seen.itemCount
  if (seen.scope !== scope) {
    setSeen({ scope, liveCount, itemCount, hasSummary, arrivals: 0 })
  } else if (
    seen.liveCount !== liveCount ||
    seen.itemCount !== knownItems ||
    seen.hasSummary !== hasSummary
  ) {
    // A read without activity or item rows leaves the last known item count in place.
    const itemDelta =
      knownItems !== null && seen.itemCount !== null ? knownItems - seen.itemCount : 0
    const rose =
      seen.liveCount !== null && liveCount !== null && liveCount - seen.liveCount + itemDelta > 0
    const arrivals = seen.hasSummary === hasSummary ? seen.arrivals : 0
    setSeen({
      scope,
      liveCount,
      itemCount: knownItems,
      hasSummary,
      arrivals: rose ? arrivals + 1 : arrivals
    })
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
  hasHomeBanner = false,
  actionableOnly = false
}: {
  bot: Bot
  sessionId: string
  /** True when BotHomeBanner occupies the centered title slot (Home Chat). */
  hasHomeBanner?: boolean
  /** The tab strip exposes task actions and leaves passive status to the tab and transcript. */
  actionableOnly?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { chats, landed } = useBotOwnChatTree(bot)
  // A /clear moved the chat to a new session; its row keeps the first one's id.
  const chat = chats.find(
    (entry) => entry.chatId === sessionId || entry.liveSessionId === sessionId
  )
  const counts = chat ? chatTaskCounts(chat) : null
  const reportedActivity = chat?.activity
  const reportedCount = reportedActivity?.kind === 'waiting-on-you' ? reportedActivity.count : 0
  const liveCount = chat ? chatLiveNeedsYouCount(chat) : 0
  const itemCount = counts
    ? counts.needsYou - liveCount
    : reportedActivity
      ? Math.max(0, reportedCount - liveCount)
      : null
  const activity =
    liveCount > reportedCount
      ? { kind: 'waiting-on-you' as const, count: liveCount }
      : reportedActivity
  // A kept tree can paint the pill; only a fresh read sets the count new work is measured from.
  const arrivals = useNeedsYouArrivals(
    `${botRefKey(bot)}\u0000${chat?.chatId ?? ''}`,
    landed && chat ? liveCount : null,
    landed ? itemCount : null,
    counts !== null
  )
  const runs = useChatTaskRuns(bot, chat ?? null)
  if (!chat) {
    return null
  }
  const placement = hasHomeBanner ? 'leading' : 'centered'
  const segments = counts ? chatTaskCountSegments(t, counts) : []
  if (counts && segments.length > 0) {
    const [primary, ...secondary] = segments
    const otherCount = secondary.reduce((sum, segment) => sum + segment.count, 0)
    const fullLabel = chatTaskCountsText(t, counts)
    const live = (chat.tasks ?? []).some((task) => runs.runOf(task).kind === 'running')
    return (
      <div data-bot-chat-activity="" data-placement={placement}>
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
            className="scrollbar-sleek max-h-(--radix-popover-content-available-height) w-80 max-w-[min(calc(100vw-1rem),var(--radix-popover-content-available-width))] overflow-y-auto data-[state=closed]:animate-none data-[state=open]:animate-none"
          >
            <BotChatTaskRows
              bot={bot}
              chat={chat}
              onOpenChat={() => setOpen(false)}
              className="p-1.5"
            />
          </PopoverContent>
        </Popover>
      </div>
    )
  }
  if (actionableOnly || !activity || activity.kind === 'idle') {
    return null
  }
  const counterparts = chatActivityCounterparts(activity)
  const label = chatActivityText(t, activity)
  const waitingOnYou = activity.kind === 'waiting-on-you'
  return (
    <div data-bot-chat-activity="" data-placement={placement}>
      <div data-bot-chat-activity-chip="" className={CHAT_STATUS_CHIP_CLASS}>
        <div
          data-bot-chat-activity-pill=""
          data-interactive="false"
          className={CHAT_STATUS_CHIP_ROW_CLASS}
        >
          <span
            key={waitingOnYou ? arrivals : undefined}
            aria-hidden
            data-bot-chat-activity-dot={waitingOnYou ? 'needs-you' : undefined}
            data-arrived={waitingOnYou && arrivals > 0 ? 'true' : undefined}
            className={CHAT_STATUS_CHIP_MARK_CLASS}
          >
            <ChatActivityDot kind={activity.kind} className="size-2" />
          </span>
          <span className="min-w-0 truncate" title={label}>
            {label}
          </span>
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
      <TooltipContent
        side="bottom"
        sideOffset={4}
        collisionPadding={8}
        wrap="normal"
        className="[overflow-wrap:anywhere]"
      >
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
