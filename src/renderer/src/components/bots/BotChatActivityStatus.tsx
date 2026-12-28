// The chat's running work under its title: its In progress items and the workers none of them holds.
// What waits on the owner is the one Needs you pill over the composer, never here, so the header
// shows nothing while the chat only waits. The popover keeps every row in reach on narrow panes.
import { Fragment, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  chatTaskCounts,
  chatTaskCountSegments,
  chatTaskSectionName,
  chatUnheldRunningWorkers,
  type ChatTaskCountSegment
} from '../../../../shared/bots/bot-chat-tasks'
import { BotChatTaskRow } from './BotChatTaskRow'
import { BotChatTaskSection } from './BotChatTaskSection'
import { BotChatTreeWorkerRow } from './BotChatTreeWorkerRow'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { useChatTaskRuns, type ChatTaskRuns } from './use-chat-task-runs'
import {
  CHAT_STATUS_CHIP_BUTTON_CLASS,
  CHAT_STATUS_CHIP_CHEVRON_CLASS,
  CHAT_STATUS_CHIP_CLASS,
  CHAT_STATUS_CHIP_DOT_CLASS,
  CHAT_STATUS_CHIP_MARK_CLASS
} from '../native-chat/tools/tasks/dock/chat-status-chip'
import './bot-chat-activity-status.css'

type ActiveSegment = ChatTaskCountSegment & { kind: 'working' | 'running' }

function isActive(segment: ChatTaskCountSegment): segment is ActiveSegment {
  return segment.kind === 'working' || segment.kind === 'running'
}

function StatusCountSegment({
  segment,
  primary = false
}: {
  segment: ActiveSegment
  primary?: boolean
}): React.JSX.Element {
  return (
    <span data-bot-chat-activity-segment="" data-primary={primary ? 'true' : undefined}>
      <span aria-hidden className={CHAT_STATUS_CHIP_MARK_CLASS}>
        <span
          data-bot-chat-activity-dot={segment.kind}
          className={segment.kind === 'running' ? CHAT_STATUS_CHIP_DOT_CLASS : 'inline-flex'}
        >
          {segment.kind === 'working' ? (
            <BotItemStatusGlyph status="working" size="compact" />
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
  const { chats } = useBotOwnChatTree(bot)
  // A /clear moved the chat to a new session; its row keeps the first one's id.
  const chat = chats.find(
    (entry) => entry.chatId === sessionId || entry.liveSessionId === sessionId
  )
  const runs = useChatTaskRuns(bot, chat ?? null)
  const counts = chat ? chatTaskCounts(chat) : null
  const segments = counts ? chatTaskCountSegments(t, counts).filter(isActive) : []
  if (!chat || segments.length === 0) {
    return null
  }
  const [primary, ...secondary] = segments
  const fullLabel = segments.map((segment) => segment.label).join(' · ')
  const live = (chat.tasks ?? []).some((task) => runs.runOf(task).kind === 'running')
  return (
    <div
      data-bot-chat-activity=""
      data-pane-side="start"
      data-placement={hasHomeBanner ? 'leading' : 'centered'}
    >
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
                  <StatusCountSegment segment={primary!} primary />
                  {secondary.map((segment) => (
                    <Fragment key={segment.kind}>
                      <span aria-hidden data-bot-chat-activity-sep="">
                        ·
                      </span>
                      <StatusCountSegment segment={segment} />
                    </Fragment>
                  ))}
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
          aria-label={fullLabel}
          align={hasHomeBanner ? 'start' : 'center'}
          sideOffset={6}
          collisionPadding={8}
          // No fade or zoom: the glass fading over the transcript showed its text through the rows.
          className="scrollbar-sleek max-h-(--radix-popover-content-available-height) w-80 max-w-[min(calc(100vw-1rem),var(--radix-popover-content-available-width))] overflow-y-auto data-[state=closed]:animate-none data-[state=open]:animate-none"
        >
          <div className="px-2 py-1.5 text-xs text-muted-foreground">{fullLabel}</div>
          <BotChatActiveRows bot={bot} chat={chat} runs={runs} />
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** The popover's rows: In progress items, then the workers running outside them; headed only when
 *  both kinds show. */
function BotChatActiveRows({
  bot,
  chat,
  runs
}: {
  bot: Bot
  chat: BotChatTreeChat
  runs: ChatTaskRuns
}): React.JSX.Element {
  const t = useTranslate()
  const working = (chat.tasks ?? []).filter((task) => task.state.kind === 'working')
  const workers = chatUnheldRunningWorkers(chat)
  const headed = working.length > 0 && workers.length > 0
  return (
    <div data-bot-chat-active-rows="" className="@container/tasks flex flex-col p-1.5">
      <BotChatTaskSection
        id="working"
        name={headed ? chatTaskSectionName(t, 'working') : null}
        hideHeading={false}
        rows={working.map((task) => (
          <BotChatTaskRow
            key={`task:${task.uid}`}
            bot={bot}
            chat={chat}
            task={task}
            run={runs.runOf(task)}
            lines={[]}
            workers={[]}
            attention={false}
          />
        ))}
      />
      <BotChatTaskSection
        id="running"
        name={headed ? t('components.native-chat.workerDock.running', 'Running') : null}
        hideHeading={false}
        // Inset like the sidebar's worker rows, so their marks line up under the task marks.
        rows={workers.map((worker) => (
          <div key={`worker:${worker.key}`} className="ml-3">
            <BotChatTreeWorkerRow bot={bot} worker={worker} chat={chat.title} />
          </div>
        ))}
      />
    </div>
  )
}
