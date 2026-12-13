// What sits under a bot chat's title: a row per open task (its workers under it when unfolded) and per
// question another of the owner's bots sent it, at most five before "Show N more"; else the chat's
// one line, or nothing while it is idle. While a task needs you, the tasks sit under Decide, Verify,
// Other, In progress and Waiting, each with its own "Show N more". The sidebar keeps these groups
// without displaying their headings. A negotiation says who is on the other side and where it stands.
import { Fragment, useState } from 'react'
import StatusIndicator from '@/components/sidebar/workspace-card/surface/StatusIndicator'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botItemWaitGroupName } from '../../../../shared/bots/bot-item-wait-reason'
import type { Worktree } from '../../../../shared/worktree/types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  chatRequestText,
  chatTaskCountsText,
  chatTaskSectionName,
  chatTaskSections,
  type ChatRequest,
  type ChatTaskCounts
} from '../../../../shared/bots/bot-chat-tasks'
import type { BotSidebarTaskView } from '../../../../shared/bots/bot-sidebar-tree'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import { BotChatActivityLine, ChatCounterpartFace } from './BotChatActivityLine'
import { NegotiationLine } from './BotChatNegotiationLine'
import { CHAT_TASK_ROW_CLASS } from './bot-chat-task-row'
import { BotChatPaging } from './BotChatRowControls'
import { BotChatTaskRow, type TaskLinesContext } from './BotChatTaskRow'
import { BotChatTaskSection } from './BotChatTaskSection'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { useChatTaskRuns } from './use-chat-task-runs'

/** Rows shown before "Show N more". */
const ROWS_SHOWN = 5

function RequestRow({
  bot,
  request,
  onOpenChat
}: {
  bot: Bot
  request: ChatRequest
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-sidebar-interactive-row=""
      className={cn(CHAT_TASK_ROW_CLASS, 'cursor-pointer pl-4 text-left outline-none')}
      onClick={onOpenChat}
    >
      <ChatCounterpartFace counterpart={request.from} hostId={bot.hostId} />
      <span className="min-w-0 flex-1 truncate">{chatRequestText(t, request)}</span>
    </button>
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
  const runs = useChatTaskRuns(bot, chat)
  const taskViews =
    tasks ?? (chat.tasks ?? []).map((task) => ({ task, lines: [], workers: [], attention: false }))
  const { headed, sections } = chatTaskSections(taskViews, (view) => view.task)
  const blocks = [
    ...sections.map((section) => ({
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
    })),
    {
      key: 'requests',
      name: null,
      rows: (chat.requests ?? []).map((request) => (
        <RequestRow
          key={`request:${request.messageId}`}
          bot={bot}
          request={request}
          onOpenChat={onOpenChat}
        />
      ))
    }
  ]
  const total = blocks.reduce((sum, block) => sum + block.rows.length, 0)
  if (total === 0) {
    return null
  }
  // Chats with only working tasks share a cap. Otherwise each task section pages independently.
  const hidden = headed || all ? 0 : Math.max(0, total - ROWS_SHOWN)
  let room = hidden > 0 ? ROWS_SHOWN : total
  return (
    <div
      data-home-chat-tasks={sidebar && chat.origin === 'home' ? '' : undefined}
      className={cn('@container/tasks flex flex-col', className)}
    >
      {blocks.map((block) => {
        if (headed) {
          return (
            <BotChatTaskSection
              key={block.key}
              id={block.key}
              name={block.name}
              rows={block.rows}
              hideHeading={sidebar !== undefined}
            />
          )
        }
        const shown = block.rows.slice(0, room)
        room -= shown.length
        return shown.length > 0 ? <Fragment key={block.key}>{shown}</Fragment> : null
      })}
      {headed ? null : (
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
          onFewer={all && total > ROWS_SHOWN ? () => setAll(false) : null}
          className="py-0.5 pl-6 in-data-home-chat-tasks:text-xs/4"
        />
      )}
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
          className="pl-1.5"
        />
      ) : null}
      {line ? (
        <BotChatActivityLine activity={line} hostId={bot.hostId} className="pr-2 pl-5.5" />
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
              <BotItemStatusGlyph status={status} />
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
