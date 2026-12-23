import { useState } from 'react'
import { ChevronDown, FileText, Globe, TerminalSquare } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotChatPaging, FOLD_TOGGLE_CLASS } from '@/components/bots/BotChatRowControls'
import { BotItemStatusIcon } from '@/components/bots/items/BotItemStatusIcon'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { StopAgentRunButton } from '@/components/people/StopAgentRunButton'
import { UNDER_STOP_CLASS } from '@/components/people/use-stop-agent-run'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import { SidebarRowName } from '../sidebar/SidebarRowName'
import type { Bot } from '../../../../shared/bot-types'
import { openConversationDelegation, openConversationRun } from './conversation-open-target'
import { ThreadSidebarChildRow } from './ConversationThreadSidebarRow'
import type {
  ConversationSidebarChildItem,
  ConversationSidebarItemStatus,
  ConversationSidebarStatusCounts
} from './use-conversation-sidebar-tree'

const ROWS_SHOWN = 5

/** Compact Bot-style live status badges (orange Needs you, yellow spinning Working, hollow Waiting). */
export function ConversationStatusSummaryBadges({
  counts
}: {
  counts: ConversationSidebarStatusCounts
}): React.JSX.Element | null {
  const t = useTranslate()
  const showNeedsYou = counts.needsYou > 0
  const showWorking = counts.working > 0
  const showWaiting = counts.waiting > 0
  if (!showNeedsYou && !showWorking && !showWaiting) {
    return null
  }
  const parts = [
    showNeedsYou
      ? t('conversations.sidebar.needsYouCount', '{{count}} need you', { count: counts.needsYou })
      : null,
    showWorking
      ? t('conversations.sidebar.workingCount', '{{count}} working', { count: counts.working })
      : null,
    showWaiting
      ? t('conversations.sidebar.waitingCount', '{{count}} waiting', { count: counts.waiting })
      : null
  ].filter(Boolean)

  return (
    <span
      data-conversation-status-summary=""
      aria-label={parts.join(' · ')}
      className="inline-flex shrink-0 items-center gap-1.5 text-[11px] leading-none text-muted-foreground tabular-nums"
    >
      {showNeedsYou ? (
        <span
          data-conversation-status-needs-you={String(counts.needsYou)}
          className="inline-flex items-center gap-0.5"
        >
          <BotItemStatusIcon status="needs_you" className="size-2" />
          {counts.needsYou}
        </span>
      ) : null}
      {showWorking ? (
        <span
          data-conversation-status-working={String(counts.working)}
          data-live-generating="true"
          className="inline-flex items-center gap-0.5"
        >
          <AgentWorkingSpinner className="size-2.5" />
          {counts.working}
        </span>
      ) : null}
      {showWaiting ? (
        <span
          data-conversation-status-waiting={String(counts.waiting)}
          className="inline-flex items-center gap-0.5"
        >
          <BotItemStatusIcon status="waiting" className="size-[8.5px]" />
          {counts.waiting}
        </span>
      ) : null}
    </span>
  )
}

/** Compact Bot-style expand/collapse chevron; rendered ONLY when a conversation has child items. */
export function ConversationExpandChevron({
  expanded,
  labelName,
  onToggle
}: {
  expanded: boolean
  labelName: string
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-conversation-expand-toggle=""
      aria-expanded={expanded}
      aria-label={
        expanded
          ? t('bots.chats.fold', 'Fold {{name}}', { name: labelName })
          : t('bots.chats.unfold', 'Unfold {{name}}', { name: labelName })
      }
      className={cn('relative size-4', FOLD_TOGGLE_CLASS)}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.stopPropagation()
        }
      }}
    >
      <ChevronDown className={cn('size-3.5 transition-transform', !expanded && '-rotate-90')} />
    </button>
  )
}

function ChildStatusGlyph({
  status
}: {
  status: ConversationSidebarItemStatus
}): React.JSX.Element {
  if (status === 'working') {
    return (
      <span
        aria-hidden
        data-live-generating="true"
        className="inline-flex size-3 shrink-0 items-center justify-center"
      >
        <AgentWorkingSpinner className="size-2.5" />
      </span>
    )
  }
  if (status === 'needs_you') {
    return (
      <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center">
        <BotItemStatusIcon status="needs_you" className="size-2" />
      </span>
    )
  }
  if (status === 'waiting') {
    return (
      <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center">
        <BotItemStatusIcon status="waiting" className="size-[8.5px]" />
      </span>
    )
  }
  if (status === 'done') {
    return (
      <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center">
        <BotItemStatusIcon status="done" className="size-[8.5px]" />
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center">
        <span className="block size-1.5 rounded-full bg-destructive" />
      </span>
    )
  }
  return (
    <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center">
      <span className="block size-1.5 rounded-full bg-muted-foreground/50" />
    </span>
  )
}

function AssociatedTabMetaIcon({
  tab,
  bots,
  active
}: {
  tab: ConversationAssociatedTab
  bots: readonly Bot[]
  active?: boolean
}): React.JSX.Element | null {
  if (tab.botId) {
    const matched = bots.find(
      (candidate) =>
        candidate.id === tab.botId && (!tab.botHostId || candidate.hostId === tab.botHostId)
    )
    if (matched) {
      return <BotAvatar bot={matched} className="size-3.5 shrink-0 rounded-[3px] text-3xs" />
    }
  }
  if (tab.agent) {
    return <AgentTypeIcon agentType={tab.agent} size={11} className="shrink-0" />
  }
  const iconTone = active ? 'text-sidebar-foreground' : 'text-muted-foreground'
  if (tab.kind === 'terminal') {
    return <TerminalSquare className={cn('size-3 shrink-0', iconTone)} />
  }
  if (tab.kind === 'browser') {
    return <Globe className={cn('size-3 shrink-0', iconTone)} />
  }
  return <FileText className={cn('size-3 shrink-0', iconTone)} />
}

/** Expandable Bot-style child list rendered beneath a People DM or Group sidebar row. */
export function ConversationSidebarSubtree({
  items,
  onSelectAssociatedTab,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
  onOpenConversation
}: {
  items: readonly ConversationSidebarChildItem[]
  onSelectAssociatedTab: (tab: ConversationAssociatedTab) => void
  onSelectThread?: (thread: ConversationThread) => void
  onRenameThread?: (thread: ConversationThread, nextTitle: string) => void
  onDeleteThread?: (thread: ConversationThread) => void
  onOpenConversation: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useBots()
  const [showAll, setShowAll] = useState(false)

  if (items.length === 0) {
    return null
  }

  const hiddenCount = showAll ? 0 : Math.max(0, items.length - ROWS_SHOWN)
  const visible = hiddenCount > 0 ? items.slice(0, ROWS_SHOWN) : items

  return (
    <div data-conversation-sidebar-subtree="" className="ml-5 flex flex-col gap-0.5 py-0.5 pr-1">
      {visible.map((item) => {
        if (item.kind === 'thread') {
          return (
            <ThreadSidebarChildRow
              key={item.id}
              thread={item.thread}
              active={item.active}
              onSelect={() => {
                if (onSelectThread) {
                  onSelectThread(item.thread)
                } else {
                  onOpenConversation()
                }
              }}
              onRename={
                onRenameThread ? (nextTitle) => onRenameThread(item.thread, nextTitle) : undefined
              }
              onDelete={onDeleteThread ? () => onDeleteThread(item.thread) : undefined}
            />
          )
        }
        const isActive = item.kind === 'associated-tab' && item.active
        const runBotName =
          item.kind === 'agent-run'
            ? (item.botName ??
              bots.find((bot) => bot.id === item.run.botId)?.name ??
              t('bots.groups.items.filterBot', 'Bot'))
            : ''
        const title =
          item.kind === 'agent-run'
            ? [runBotName, item.task].filter(Boolean).join(' · ')
            : item.title
        const emphasized = isActive || item.status === 'needs_you' || item.status === 'working'
        const metaText =
          item.kind === 'associated-tab'
            ? item.tab.botName ||
              (item.tab.source === 'handoff'
                ? t('conversations.associatedTab.handoffBadge', 'Handoff')
                : null)
            : item.kind === 'delegation'
              ? item.status === 'needs_you'
                ? t('bots.items.status.needsYou', 'Needs you')
                : item.status === 'working'
                  ? t('bots.items.status.working', 'In progress')
                  : item.status === 'waiting'
                    ? t('bots.items.status.waiting', 'Waiting')
                    : t('bots.items.status.done', 'Done')
              : item.status === 'waiting'
                ? t('bots.items.status.waiting', 'Waiting')
                : item.stepLabel || t('bots.items.status.working', 'In progress')

        const row = (
          <button
            key={item.id}
            type="button"
            data-conversation-sidebar-child={item.id}
            data-child-status={item.status}
            title={metaText ? `${title} · ${metaText}` : title}
            data-sidebar-interactive-row=""
            data-sidebar-active-row={isActive ? 'true' : undefined}
            aria-current={isActive ? 'true' : undefined}
            onClick={() => {
              if (item.kind === 'associated-tab') {
                onSelectAssociatedTab(item.tab)
              } else {
                onOpenConversation()
                // The conversation may be the open one already: the panel then shows this row's own.
                if (item.kind === 'agent-run') {
                  const thread = items.find(
                    (entry) => entry.kind === 'thread' && entry.thread.id === item.run.threadId
                  )
                  if (thread?.kind === 'thread') {
                    onSelectThread?.(thread.thread)
                  }
                  openConversationRun(item.run)
                } else {
                  openConversationDelegation(item.delegation)
                }
              }
            }}
            className={cn(
              'flex h-5.5 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs leading-4 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
              isActive && 'font-semibold text-sidebar-foreground'
            )}
          >
            <ChildStatusGlyph status={item.status} />
            <SidebarRowName
              className={cn(
                'min-w-0 flex-1 truncate',
                isActive
                  ? 'font-semibold text-sidebar-foreground'
                  : emphasized
                    ? 'text-foreground/90'
                    : 'text-muted-foreground'
              )}
            >
              {title}
            </SidebarRowName>
            {metaText ? (
              <span
                className={cn(
                  'max-w-[38%] shrink-0 truncate text-[11px] text-muted-foreground',
                  item.kind === 'agent-run' && UNDER_STOP_CLASS
                )}
              >
                {metaText}
              </span>
            ) : null}
            {item.kind === 'associated-tab' ? (
              <AssociatedTabMetaIcon tab={item.tab} bots={bots} active={isActive} />
            ) : null}
            {isActive ? <SidebarActiveDot /> : null}
          </button>
        )
        // A button cannot hold another, so Stop sits over the row's end.
        return item.kind === 'agent-run' ? (
          <div key={item.id} className="group/agent-run relative flex min-w-0 items-center">
            {row}
            <StopAgentRunButton
              run={item.run}
              botName={runBotName}
              className="absolute right-0.5"
            />
          </div>
        ) : (
          row
        )
      })}
      <BotChatPaging
        more={
          hiddenCount > 0
            ? [
                {
                  label: t('bots.activity.showMoreTasks', 'Show {{count}} more', {
                    count: hiddenCount
                  }),
                  onClick: () => setShowAll(true)
                }
              ]
            : []
        }
        onFewer={showAll && items.length > ROWS_SHOWN ? () => setShowAll(false) : null}
        className="py-0.5 pl-4"
      />
    </div>
  )
}
