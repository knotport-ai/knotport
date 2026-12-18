// Single-line grouped task list for per-conversation scoped tasks inside the Home right sidebar,
// matching Bot Home row density ([status icon] [single-line title] [timestamp]).
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BOT_ITEM_GROUP_IDS, type BotItemGroupId } from '../../../../shared/bots/bot-item-groups'
import { botItemGroupName } from '../../../../shared/bots/bot-item-status-name'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import type { ConversationScopedTask } from './conversation-scope-tasks'

const NEXT_STATUS_CYCLE: Record<BotItemStatus, BotItemStatus> = {
  planned: 'working',
  working: 'done',
  waiting: 'working',
  needs_you: 'done',
  done: 'planned',
  canceled: 'planned'
}

export function conversationTaskGroupOf(status: BotItemStatus): BotItemGroupId {
  switch (status) {
    case 'needs_you':
      return 'needs_you'
    case 'working':
      return 'working'
    case 'waiting':
      return 'waiting'
    case 'planned':
      return 'planned'
    case 'done':
    case 'canceled':
      return 'closed'
  }
}

export function groupConversationScopedTasks(
  tasks: readonly ConversationScopedTask[],
  needsYouOnly = false
): Record<BotItemGroupId, ConversationScopedTask[]> {
  const grouped: Record<BotItemGroupId, ConversationScopedTask[]> = {
    needs_you: [],
    working: [],
    waiting: [],
    planned: [],
    snoozed: [],
    stale: [],
    closed: []
  }
  for (const task of tasks) {
    if (!needsYouOnly || task.status === 'needs_you') {
      grouped[conversationTaskGroupOf(task.status)].push(task)
    }
  }
  return grouped
}

export function ConversationScopedTasksSection({
  tasksByGroup,
  now,
  onSetStatus,
  onRemove
}: {
  tasksByGroup: Record<BotItemGroupId, ConversationScopedTask[]>
  now: number
  onSetStatus: (id: string, status: BotItemStatus) => Promise<void>
  onRemove: (id: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  return (
    <div className="flex flex-col gap-2" data-conversation-scoped-tasks="">
      {BOT_ITEM_GROUP_IDS.map((groupId) => {
        const groupTasks = tasksByGroup[groupId]
        if (groupTasks.length === 0) {
          return null
        }
        return (
          <section key={groupId} className="flex flex-col gap-0.5">
            <BotPanelSectionHeader title={botItemGroupName(groupId, t)} />
            <div className="flex flex-col">
              {groupTasks.map((task) => {
                const closed = task.status === 'done' || task.status === 'canceled'
                return (
                  <div
                    key={task.id}
                    data-conversation-task-row={task.id}
                    data-single-line-row=""
                    title={task.title}
                    className="group/task relative flex min-w-0 items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent"
                  >
                    <button
                      type="button"
                      aria-label={t('people.sidebar.toggleTaskStatus', 'Advance task status')}
                      onClick={() => void onSetStatus(task.id, NEXT_STATUS_CYCLE[task.status])}
                      className="flex h-5 w-4 shrink-0 cursor-pointer items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <BotItemStatusGlyph status={task.status} />
                    </button>
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-[13px] leading-5',
                        closed ? 'text-muted-foreground line-through' : 'text-foreground'
                      )}
                    >
                      {task.title}
                    </span>
                    <RowAgeColumn className="group-hover/task:invisible group-has-[:focus-visible]/task:invisible @max-[284px]:hidden">
                      {formatUiShortTimeAgo(task.updatedAt, intlLocale, now)}
                    </RowAgeColumn>
                    <span className="pointer-events-none absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center opacity-0 group-hover/task:pointer-events-auto group-hover/task:opacity-100 group-has-[:focus-visible]/task:pointer-events-auto group-has-[:focus-visible]/task:opacity-100">
                      <Button
                        type="button"
                        variant="ghost-on-accent"
                        size="icon-xs"
                        aria-label={t('people.sidebar.removeTask', 'Remove task')}
                        onClick={() => void onRemove(task.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}
