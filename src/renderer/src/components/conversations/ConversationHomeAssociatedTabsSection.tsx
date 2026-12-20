// Single-line associated sub-chat & handoff list for the People/Group Home right sidebar,
// matching Bot Home row density ([status icon] [optional inline bot avatar] [title] [timestamp]).
import type React from 'react'
import { ListChecks, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type {
  ConversationAssociatedTab,
  ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItemFilter } from '../../../../shared/bots/bot-item-groups'
import type { BotItem, BotItemStatus } from '../../../../shared/bots/bot-items'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { BotItemRowFace } from '../bots/items/BotItemRowFace'
import { BotItemStatusIcon } from '../bots/items/BotItemStatusIcon'
import { BotItemsFilterButton } from '../bots/items/BotItemsFilter'
import type { ConversationTabLiveStatus } from './use-conversation-tab-statuses'

function associatedTabStatusIcon(status: ConversationTabLiveStatus): BotItemStatus {
  switch (status) {
    case 'needs_you':
      return 'needs_you'
    case 'working':
      return 'working'
    case 'waiting':
      return 'waiting'
    case 'done':
      return 'done'
    case 'failed':
      return 'canceled'
    case 'idle':
      return 'planned'
  }
}

export function ConversationHomeAssociatedTabsSection({
  origin,
  tabs,
  statuses,
  candidateBots,
  now
}: {
  origin: ConversationOrigin
  tabs: readonly ConversationAssociatedTab[]
  statuses: ReadonlyMap<string, ConversationTabLiveStatus>
  candidateBots: readonly Bot[]
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  if (tabs.length === 0) {
    return null
  }

  return (
    <section className="flex flex-col gap-0.5" data-conversation-home-tabs="">
      <BotPanelSectionHeader title={t('conversations.sidebar.associatedTabs', 'Sub-chats')} />
      <div className="flex flex-col">
        {tabs.map((tab) => {
          const status = statuses.get(tab.id) ?? (tab.kind === 'agent-chat' ? 'waiting' : 'idle')
          const tabBot = tab.botId
            ? (candidateBots.find(
                (candidate) =>
                  candidate.id === tab.botId &&
                  (!tab.botHostId || candidate.hostId === tab.botHostId)
              ) ?? null)
            : null
          const closed = status === 'done' || status === 'failed'
          return (
            <button
              key={tab.id}
              type="button"
              data-conversation-home-tab-row={tab.id}
              data-single-line-row=""
              title={tab.title}
              onClick={() => useAppStore.getState().selectConversationAssociatedTab(origin, tab.id)}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                <BotItemStatusIcon status={associatedTabStatusIcon(status)} />
              </span>
              {tabBot ? <BotItemRowFace bot={tabBot} /> : null}
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-[13px] leading-5',
                  closed ? 'text-muted-foreground' : 'text-foreground'
                )}
              >
                {tab.title}
              </span>
              <RowAgeColumn className="@max-[284px]:hidden">
                {formatUiShortTimeAgo(tab.updatedAt, intlLocale, now)}
              </RowAgeColumn>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function ConversationHomeHeader({
  avatar,
  title,
  titleMark,
  subtitle,
  totalNeedsYou,
  showFilterButton,
  shownItems,
  filter,
  onFilter,
  candidateBots,
  openCounts,
  cleared,
  named,
  onToggleAddTask
}: {
  avatar: React.ReactNode
  title: string
  titleMark?: React.ReactNode
  subtitle: string
  totalNeedsYou: number
  showFilterButton: boolean
  shownItems: readonly BotItem[]
  filter: BotItemFilter
  onFilter: (next: BotItemFilter) => void
  candidateBots: readonly Bot[]
  openCounts: ReadonlyMap<string, number>
  cleared: BotItemFilter
  named: string
  onToggleAddTask: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between gap-2.5 pr-0.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {avatar}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[13px] font-semibold leading-4.5 text-foreground">
              {title}
            </span>
            {titleMark}
          </div>
          <div className="truncate text-[11px] leading-4 text-muted-foreground">
            {totalNeedsYou > 0
              ? t('bots.connectors.needYou', '{{count}} need you', {
                  count: totalNeedsYou,
                  defaultValue_one: '{{count}} needs you'
                })
              : subtitle}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {showFilterButton ? (
          <BotItemsFilterButton
            items={shownItems}
            filter={filter}
            onFilter={onFilter}
            group={{
              bots: candidateBots.map((bot) => ({
                bot,
                count: openCounts.get(bot.id) ?? 0
              })),
              cleared,
              named: named || null
            }}
          />
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-conversation-add-task=""
              aria-label={t('people.sidebar.addTask', 'New task')}
              onClick={onToggleAddTask}
            >
              <Plus className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('people.sidebar.addTask', 'New task')}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

export function ConversationHomeTaskForm({
  value,
  onChange,
  onSubmit
}: {
  value: string
  onChange: (next: string) => void
  onSubmit: (event: React.FormEvent) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <form
      onSubmit={onSubmit}
      data-conversation-task-form=""
      className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2 py-1.5"
    >
      <input
        type="text"
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('people.sidebar.taskPlaceholder', 'Add a task for this chat…')}
        className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
      />
      <Button type="submit" size="xs" variant="secondary" disabled={!value.trim()}>
        {t('common.add', 'Add')}
      </Button>
    </form>
  )
}

export function ConversationHomeEmptyState({
  addingTask,
  onStartAddTask
}: {
  addingTask: boolean
  onStartAddTask: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-xs text-muted-foreground">
      <ListChecks className="size-5 opacity-70" />
      <span className="text-[12px] font-medium text-foreground">
        {t('people.sidebar.emptyTasksTitle', 'No tasks in this chat yet')}
      </span>
      <span className="text-[11px] leading-relaxed">
        {t(
          'people.sidebar.emptyTasksBody',
          'Mention a bot or add a task to track work scoped to this conversation.'
        )}
      </span>
      {!addingTask ? (
        <Button type="button" variant="outline" size="xs" className="mt-1" onClick={onStartAddTask}>
          <Plus className="size-3" />
          {t('people.sidebar.addTask', 'New task')}
        </Button>
      ) : null}
    </div>
  )
}
