// A chat lists its tasks and keeps unassigned messages behind a single sidebar disclosure.
import { Fragment, useState } from 'react'
import { ChevronRight, Ellipsis, Inbox } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel
} from '@/components/ui/dropdown-menu'
import { callBotRpc } from '@/lib/bot-hosts'
import { chatTreeRead } from './use-bot-chat-tree'
import StatusIndicator from '@/components/sidebar/workspace-card/surface/StatusIndicator'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botItemWaitGroupName } from '../../../../shared/bots/bot-item-wait-reason'
import type { Worktree } from '../../../../shared/worktree/types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  chatTaskCountsText,
  chatTaskSectionName,
  chatTaskSections,
  type ChatRequest,
  type ChatTaskCounts
} from '../../../../shared/bots/bot-chat-tasks'
import type { BotSidebarTaskView } from '../../../../shared/bots/bot-sidebar-tree'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import { shownRowCount } from '../../../../shared/list-overflow'
import { BotChatActivityLine, ChatCounterpartFace } from './BotChatActivityLine'
import { NegotiationLine } from './BotChatNegotiationLine'
import { CHAT_TASK_ROW_CLASS } from './bot-chat-task-row'
import { BOT_TREE_STEP_CLASS, BotChatPaging } from './BotChatRowControls'
import { BotChatTaskRow, type TaskLinesContext } from './BotChatTaskRow'
import { BotChatTaskSection, CHAT_TASK_SECTION_ROWS } from './BotChatTaskSection'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { useChatTaskRuns } from './use-chat-task-runs'
import {
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'

/** Rows shown before "Show N more". */
const ROWS_SHOWN = 5

function RequestRow({
  bot,
  request,
  chat,
  onOpenChat
}: {
  bot: Bot
  request: ChatRequest
  chat: BotChatTreeChat
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const route = async (uid: string | null) => {
    setSaving(true)
    try {
      await callBotRpc(bot, 'bots.items.owner.routeRequest', {
        botId: bot.id,
        messageId: request.messageId,
        uid
      })
      chatTreeRead.request({ hostId: bot.hostId, id: bot.id })
    } catch {
      toast.error(t('bots.activity.routeFailed', 'Could not save this request. Try again.'))
    } finally {
      setSaving(false)
    }
  }
  const row = (
    <button
      type="button"
      data-sidebar-interactive-row=""
      className={cn(
        CHAT_TASK_ROW_CLASS,
        BOT_SIDEBAR_ROW_INSET_CLASS,
        'flex-1 cursor-pointer text-left outline-none'
      )}
      onClick={onOpenChat}
    >
      <span className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>
        <ChatCounterpartFace counterpart={request.from} hostId={bot.hostId} />
      </span>
      <span className="min-w-0 flex-1 truncate">{request.subject}</span>
    </button>
  )
  if (!request.canRoute) {
    return row
  }
  return (
    <div className="flex min-w-0 items-center">
      {row}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={saving}
            aria-label={t('bots.activity.routeRequest', 'Choose task for {{subject}}', {
              subject: request.subject
            })}
            className="mr-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Ellipsis className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-72">
          <DropdownMenuItem onSelect={() => void route(null)}>
            {t('bots.activity.createTask', 'Create new task')}
          </DropdownMenuItem>
          {chat.tasks?.length ? (
            <DropdownMenuLabel>{t('bots.activity.attachTask', 'Attach to task')}</DropdownMenuLabel>
          ) : null}
          {chat.tasks?.map((task) => (
            <DropdownMenuItem key={task.uid} onSelect={() => void route(task.uid)}>
              <span className="truncate">
                #{task.number} {task.title}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** A chat's task and request rows, capped; in the sidebar each task can unfold to its workers. */
export function BotChatTaskRows({
  bot,
  chat,
  tasks,
  onOpenChat,
  sidebar,
  className
}: {
  bot: Bot
  chat: BotChatTreeChat
  /** The sidebar's views, with each task's workspaces; the chat's tasks alone elsewhere. */
  tasks?: readonly BotSidebarTaskView<Worktree>[]
  onOpenChat: () => void
  sidebar?: TaskLinesContext
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [all, setAll] = useState(false)
  const [sorting, setSorting] = useState(false)
  const pending = sidebar ? (chat.requests ?? []) : []
  const runs = useChatTaskRuns(bot, chat)
  const taskViews =
    tasks ?? (chat.tasks ?? []).map((task) => ({ task, lines: [], workers: [], attention: false }))
  const { headed, sections } = chatTaskSections(taskViews, (view) => view.task)
  const blocks = sections.map((section) => ({
    key: section.waitGroup ? `waiting-${section.waitGroup}` : section.id,
    name: section.waitGroup
      ? botItemWaitGroupName(section.waitGroup, t)
      : headed
        ? chatTaskSectionName(t, section.id)
        : null,
    rows: section.views.map((view) => (
      <BotChatTaskRow
        key={`task:${view.task.uid}`}
        bot={bot}
        chat={chat}
        task={view.task}
        run={runs.runOf(view.task)}
        lines={view.lines}
        workers={view.workers}
        attention={view.attention}
        {...(sidebar ? { sidebar } : {})}
      />
    ))
  }))
  const total = blocks.reduce((sum, block) => sum + block.rows.length, 0)
  if (total === 0 && !pending.length) {
    return null
  }
  // The sidebar hides the status headings, so its task groups share a footer.
  const sharedPaging = !headed || sidebar !== undefined
  const limit = headed
    ? blocks.reduce(
        (sum, block) => sum + shownRowCount(block.rows.length, CHAT_TASK_SECTION_ROWS),
        0
      )
    : ROWS_SHOWN
  const hidden = sharedPaging && !all ? Math.max(0, total - limit) : 0
  return (
    <div
      data-home-chat-tasks={sidebar && chat.origin === 'home' ? '' : undefined}
      className={cn('@container/tasks flex flex-col', className)}
    >
      {pending.length > 0 ? (
        <>
          <button
            type="button"
            data-sidebar-interactive-row=""
            className={cn(CHAT_TASK_ROW_CLASS, BOT_SIDEBAR_ROW_INSET_CLASS, 'text-left')}
            aria-expanded={sorting}
            onClick={() => setSorting((value) => !value)}
          >
            <Inbox aria-hidden className="size-3 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {t('bots.activity.toSort', 'To sort ({{count}})', { count: pending.length })}
            </span>
            <ChevronRight aria-hidden className={cn('size-3 shrink-0', sorting && 'rotate-90')} />
          </button>
          {sorting ? (
            <div className={cn('flex flex-col', BOT_TREE_STEP_CLASS)}>
              {pending.map((request) => (
                <RequestRow
                  key={request.messageId}
                  bot={bot}
                  chat={chat}
                  request={request}
                  onOpenChat={onOpenChat}
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {blocks.map((block) => {
        if (headed) {
          return (
            <BotChatTaskSection
              key={block.key}
              id={block.key}
              name={block.name}
              rows={
                sidebar && hidden > 0
                  ? block.rows.slice(0, shownRowCount(block.rows.length, CHAT_TASK_SECTION_ROWS))
                  : block.rows
              }
              hideHeading={sidebar !== undefined}
            />
          )
        }
        const shown = hidden > 0 ? block.rows.slice(0, limit) : block.rows
        return shown.length > 0 ? <Fragment key={block.key}>{shown}</Fragment> : null
      })}
      {sharedPaging ? (
        <BotChatPaging
          more={
            hidden > 0
              ? [
                  {
                    label: t('bots.activity.showMoreTasks', 'Show {{count}} more', {
                      count: hidden
                    }),
                    onClick: () => setAll(true)
                  }
                ]
              : []
          }
          onFewer={all && total > limit ? () => setAll(false) : null}
          sidebar={sidebar !== undefined}
          className={cn('py-0.5 in-data-home-chat-tasks:text-xs/4', !sidebar && 'pl-5.5')}
        />
      ) : null}
    </div>
  )
}

/** Under a sidebar chat's title: its negotiation line, its task rows, else its one line unless idle. */
export function BotSidebarChatBody({
  bot,
  chat,
  tasks,
  onOpenChat,
  sidebar
}: {
  bot: Bot
  chat: BotChatTreeChat
  tasks: readonly BotSidebarTaskView<Worktree>[]
  onOpenChat: () => void
  sidebar: TaskLinesContext
}): React.JSX.Element | null {
  const holds = tasks.length > 0 || (chat.requests?.length ?? 0) > 0
  const line =
    !holds && !chat.negotiation && chat.activity && chat.activity.kind !== 'idle'
      ? chat.activity
      : null
  if (!chat.negotiation && !holds && !line) {
    return null
  }
  return (
    <div className="flex flex-col">
      <NegotiationLine chat={chat} />
      {holds ? (
        <BotChatTaskRows
          bot={bot}
          chat={chat}
          tasks={tasks}
          onOpenChat={onOpenChat}
          sidebar={sidebar}
        />
      ) : null}
      {line ? (
        <BotChatActivityLine activity={line} hostId={bot.hostId} chatChild className="pr-2" />
      ) : null}
    </div>
  )
}

/** A chat row's task counts: the task rows' own marks with their counts where the row is narrow, the
 *  words where it has room; the row's label always carries the words. */
export function BotChatTaskSummary({ counts }: { counts: ChatTaskCounts }): React.JSX.Element {
  const t = useTranslate()
  const marks: [BotItemStatus, number][] = [
    ['needs_you', counts.needsYou],
    ['working', counts.working],
    ['waiting', counts.waiting]
  ]
  return (
    <>
      <span
        aria-hidden
        className="inline-flex items-center gap-1.5 in-data-home-chat-tasks:text-2xs/3.5 @min-[25rem]/bot-chat:hidden"
      >
        {marks.map(([status, count]) =>
          count > 0 ? (
            <span key={status} className="inline-flex items-center gap-0.5">
              <BotItemStatusGlyph status={status} size="compact" />
              {count}
            </span>
          ) : null
        )}
        {counts.running > 0 ? (
          <span className="inline-flex items-center gap-0.5">
            <StatusIndicator status="working" showTooltip={false} quiet />
            {counts.running}
          </span>
        ) : null}
      </span>
      <span className="hidden in-data-home-chat-tasks:text-2xs/3.5 @min-[25rem]/bot-chat:inline">
        {chatTaskCountsText(t, counts)}
      </span>
    </>
  )
}
