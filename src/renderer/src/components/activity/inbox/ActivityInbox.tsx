// Activity with the app rail on: one flat list of notifications, unread above read, newest first in each. Read rows
// stay, at a lighter title weight, until you clear them; Unreads hides read news but keeps to-dos and every bot
// item still in Needs you. Never a monitor of what is running. The rows come from the window's unread projection
// (`ActivityUnreadProjectionHost`). That projection also supplies the rail's count of pending agent requests.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import { BotItemsReadFailed } from '@/components/bots/items/BotItemsReadFailed'
import { getFocusedAgentPaneKeyForWorktree } from '@/components/sidebar/workspace-card/activity/focused-agent-row-highlight'
import type { ThreadReadFilter } from '../../../../../shared/agent-status/presentation/agents-view-thread-filters'
import { useActivityThreadActionBindings } from '../thread-list/use-activity-thread-action-bindings'
import { botOfWorkspace } from './activity-inbox-bot-workspace'
import { ActivityInboxEntryRow, type ActivityInboxEntry } from './activity-inbox-entries'
import { summarizePickedActivityEntries } from './activity-inbox-assemble'
import { SharedTaskRequests } from '../../bots/items/SharedTaskRequests'
import { ActivityInboxEmpty } from './ActivityInboxEmpty'
import { ActivityInboxHeaderCount } from './ActivityInboxHeaderCount'
import { ActivityInboxMarkAllRead } from './ActivityInboxMarkAllRead'
import { ActivityInboxToolbar } from './ActivityInboxToolbar'
import {
  filterActivityInboxEntries,
  type ActivityInboxStatusFilter
} from './activity-inbox-filters'
import { ActivityInboxRowHandlersContext } from './ActivityInboxRowControls'
import { useActivityInboxActions } from './use-activity-inbox-actions'
import type { ItemEntry } from './activity-inbox-bot-item-reads'
import { holdActivityInboxOpen } from './activity-inbox-open'
import { withOpenedEntry } from './activity-inbox-opened'
import { isActivityInboxEntryNews } from './activity-inbox-entry-state'
import {
  createActivityInboxSelection,
  useActivityInboxPickedKeys
} from './activity-inbox-selection'
import { useActivityInboxKeyboard } from './use-activity-inbox-keyboard'
import {
  NO_ACTIVITY_INBOX_RANKS,
  orderActivityInboxEntries,
  sameActivityInboxRanks,
  type ActivityInboxRanks
} from './activity-inbox-order'
import { hasActivityUnreadNews, useActivityUnreadProjection } from './activity-unread-projection'

const NO_KEYS: ReadonlySet<string> = new Set()
// Title, two body lines and the context line; rows measure themselves once mounted.
const ROW_HEIGHT_ESTIMATE_PX = 96

/**
 * Agents waiting on you, bots' items in Needs you, access requests, and finished turns, in one list, unread
 * above read and newest first in each. A bot's own chats and workspaces show as that bot; dispatched child
 * workers never show.
 */
export default function ActivityInbox({
  actionsTarget,
  countTarget,
  readFilter,
  setReadFilter,
  onNavigate
}: {
  actionsTarget?: HTMLElement | null
  countTarget?: HTMLElement | null
  readFilter: ThreadReadFilter
  setReadFilter: (filter: ThreadReadFilter) => void
  onNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const projection = useActivityUnreadProjection()
  const { allThreads, bots, agentEntries, hiddenUnread, itemsByBot, approvals } = projection
  const acknowledgeAgents = useAppStore((s) => s.acknowledgeAgents)
  const unacknowledgeAgents = useAppStore((s) => s.unacknowledgeAgents)
  const [opened, setOpened] = useState<ActivityInboxEntry | null>(null)
  const [popoverItem, setPopoverItem] = useState<{ key: string; worktreeId: string | null } | null>(
    null
  )
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  if (popoverItem && popoverItem.worktreeId !== activeWorktreeId) {
    setPopoverItem(null)
  }
  const popoverItemKey =
    popoverItem && popoverItem.worktreeId === activeWorktreeId ? popoverItem.key : null
  const focusedPaneKey = useAppStore((s) =>
    s.activeView === 'terminal' && s.activeWorktreeId
      ? getFocusedAgentPaneKeyForWorktree(s, s.activeWorktreeId)
      : null
  )
  // Tells the projection host this visit is open: it builds the read rows past the budget and holds the bots'
  // seen cursors for the visit.
  useEffect(holdActivityInboxOpen, [])
  // The projection's rows, plus the one you opened, kept until another opens.
  const entries = useMemo(
    () =>
      withOpenedEntry(projection.entries, opened, allThreads, (thread) =>
        botOfWorkspace(useAppStore.getState(), bots, thread.worktree)
      ),
    [projection.entries, opened, allThreads, bots]
  )

  const unreadsOnly = readFilter === 'unread'
  const [statusFilter, setStatusFilter] = useState<ActivityInboxStatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const clearFilters = useCallback(() => {
    setStatusFilter('all')
    setSearchQuery('')
  }, [])
  // Rows read while Unreads is on stay, drawn read, until you flip it or leave Activity: none jumps away mid-read.
  const [keptWhileUnreadsOnly, setKeptWhileUnreadsOnly] = useState<ReadonlySet<string>>(NO_KEYS)
  const keepListed = useCallback(
    (keys: readonly string[]) => {
      if (!unreadsOnly || keys.length === 0) {
        return
      }
      setKeptWhileUnreadsOnly((previous) => new Set([...previous, ...keys]))
    },
    [unreadsOnly]
  )
  // Unread above read, each row keeping its group for the visit: reading one never moves it (see the order).
  // The groups are React state, moved on only once a render commits, so a render React discards changes none.
  const [committedRanks, setCommittedRanks] = useState<ActivityInboxRanks>(NO_ACTIVITY_INBOX_RANKS)
  const setUnreadsOnly = useCallback(
    (on: boolean) => {
      setKeptWhileUnreadsOnly(NO_KEYS)
      // Flipping the view regroups, as kept rows reset with it.
      setCommittedRanks(NO_ACTIVITY_INBOX_RANKS)
      setReadFilter(on ? 'unread' : 'all')
    },
    [setReadFilter]
  )
  const ordering = useMemo(
    () => orderActivityInboxEntries(committedRanks, entries),
    [committedRanks, entries]
  )
  useEffect(() => {
    if (!sameActivityInboxRanks(committedRanks, ordering.ranks)) {
      setCommittedRanks(ordering.ranks)
    }
  }, [committedRanks, ordering.ranks])
  const shownEntries = useMemo(
    () =>
      filterActivityInboxEntries(ordering.ordered, {
        unreadsOnly,
        keptWhileUnreadsOnly,
        statusFilter,
        searchQuery
      }),
    [ordering.ordered, unreadsOnly, keptWhileUnreadsOnly, statusFilter, searchQuery]
  )

  const [selection] = useState(createActivityInboxSelection)
  const pickableEntries = useMemo(
    () => shownEntries.filter(isActivityInboxEntryNews),
    [shownEntries]
  )
  useLayoutEffect(() => {
    selection.setPickable(pickableEntries.map((entry) => entry.key))
  }, [selection, pickableEntries])
  const pickedKeys = useActivityInboxPickedKeys(selection)

  const agentThreads = useMemo(() => agentEntries.map((entry) => entry.thread), [agentEntries])
  // To-dos are left alone: an agent blocked on you stays unread until you open it or answer it. A bot's unread
  // finished turns are read too, as they were when they were listed, though they enable nothing here.
  const markAllReadThreads = useMemo(
    () => [
      ...agentEntries.filter((entry) => !entry.todo).map((entry) => entry.thread),
      ...hiddenUnread
    ],
    [agentEntries, hiddenUnread]
  )
  const threadActions = useActivityThreadActionBindings({
    visibleThreads: agentThreads,
    markAllReadThreads,
    acknowledgeAgents,
    unacknowledgeAgents
  })
  const unreadItemRows = useMemo(
    () =>
      entries.filter(
        (entry): entry is ItemEntry =>
          entry.kind === 'item' && !entry.gone && !entry.todo && !entry.read
      ),
    [entries]
  )
  // Enabled by the very rows Unreads shows: never by a row the list leaves out (a to-do, or a bot's hidden turn).
  const hasUnread = hasActivityUnreadNews(projection.unread)

  const actions = useActivityInboxActions({
    entries,
    shownEntries,
    itemsByBot,
    unreadItemRows,
    threadActions,
    selection,
    keepListed,
    openedKey: opened?.key ?? null,
    setOpened,
    setPopoverItem
  })

  // A bot item or access request you opened stays selected until you open another row, wherever focus goes
  // next (opening one focuses the bot's chat). Otherwise an agent row follows the pane you have focused; until
  // a focus lands, the agent row you opened keeps the highlight.
  const focusedKey = focusedPaneKey === null ? null : `agent:${focusedPaneKey}`
  const selectedKey =
    opened && opened.kind !== 'agent' ? opened.key : (focusedKey ?? opened?.key ?? null)

  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const attachScrollElement = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el
    setScrollElement(el)
  }, [])
  const listRef = useRef<HTMLDivElement | null>(null)
  const orderedKeys = useMemo(() => shownEntries.map((entry) => entry.key), [shownEntries])
  const keyboard = useActivityInboxKeyboard({
    listRef,
    fallbackFocusRef: scrollRef,
    orderedKeys,
    onToggleRead: actions.toggleReadByKey,
    onClear: actions.clearByKey,
    onPick: actions.pickByKey,
    onDropPicks: actions.dropPicks,
    onMarkAllRead: actions.markAllRead
  })

  // A bot whose items are still being read may hold the only rows: say nothing rather than "all caught up".
  const itemsPending = projection.pending
  const showApprovals = approvals > 0 && statusFilter === 'all' && !searchQuery.trim()
  const hasRows = entries.length > 0 || showApprovals
  const headerActions = actionsTarget
    ? createPortal(
        <ActivityInboxMarkAllRead disabled={!hasUnread} onMarkAllRead={actions.markAllRead} />,
        actionsTarget
      )
    : null
  // A bot whose list could not be read at all: Retry where its rows would be.
  const failedReads = useMemo(
    () => [...itemsByBot].filter(([, report]) => report.failed),
    [itemsByBot]
  )

  const handlePopoverOpenChange = useCallback((key: string, open: boolean) => {
    setPopoverItem((current) =>
      open
        ? { key, worktreeId: useAppStore.getState().activeWorktreeId }
        : current?.key === key
          ? null
          : current
    )
  }, [])
  const closePopover = useCallback(() => setPopoverItem(null), [])
  const firstRowKey = shownEntries[0]?.key ?? null
  const renderRow = useCallback(
    (entry: ActivityInboxEntry) => (
      <ActivityInboxEntryRow
        key={entry.key}
        entry={entry}
        isFirst={entry.key === firstRowKey}
        selected={entry.key === selectedKey}
        popoverOpen={entry.key === popoverItemKey}
        onPopoverOpenChange={handlePopoverOpenChange}
        onClosePopover={closePopover}
        onOpened={actions.openEntry}
        onOpenThread={threadActions.selectThread}
        onNavigate={onNavigate}
      />
    ),
    [
      firstRowKey,
      selectedKey,
      popoverItemKey,
      handlePopoverOpenChange,
      closePopover,
      actions.openEntry,
      threadActions.selectThread,
      onNavigate
    ]
  )

  const bulk = useCallback(
    (action: Parameters<typeof actions.bulk>[0]) => {
      actions.bulk(action)
      // Clearing every row takes the toolbar with it: keep focus in Activity.
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) {
          scrollRef.current?.focus({ preventScroll: true })
        }
      })
    },
    [actions]
  )
  const { pickedEntries, readCount, pickedHasRead, pickedHasUnread } =
    summarizePickedActivityEntries(pickableEntries, pickedKeys)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {headerActions}
      <ActivityInboxHeaderCount
        approvals={showApprovals ? approvals : 0}
        rows={shownEntries}
        target={countTarget}
        pending={itemsPending}
      />
      {failedReads.map(([key, report]) => (
        <BotItemsReadFailed key={key} onRetry={report.retry} />
      ))}
      {hasRows ? (
        <ActivityInboxToolbar
          pickedCount={pickedEntries.length}
          pickableCount={pickableEntries.length}
          readCount={readCount}
          pickedHasRead={pickedHasRead}
          pickedHasUnread={pickedHasUnread}
          pickedHasClearable={actions.hasClearable(pickedEntries)}
          unreadsOnly={unreadsOnly}
          onUnreadsOnlyChange={setUnreadsOnly}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onPickAll={actions.pickAll}
          onPickPreset={actions.pickPreset}
          onBulk={bulk}
        />
      ) : null}
      <div
        ref={attachScrollElement}
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-stable px-1.5 pt-1.5 pb-2 outline-none scrollbar-sleek"
      >
        {showApprovals ? <SharedTaskRequests pendingFor={null} /> : null}
        {shownEntries.length > 0 ? (
          <ActivityInboxRowHandlersContext.Provider value={actions.rowHandlers}>
            <div
              ref={listRef}
              role="list"
              aria-label={t('appRail.activity', 'Activity')}
              data-picking={pickedEntries.length > 0 ? 'true' : undefined}
              className="group/inbox isolate"
              onKeyDown={keyboard.onKeyDown}
              onFocus={keyboard.onFocus}
            >
              <VirtualizedList
                rows={shownEntries}
                getRowKey={(entry) => entry.key}
                renderRow={renderRow}
                scrollElement={scrollElement}
                estimateRowHeightPx={ROW_HEIGHT_ESTIMATE_PX}
                activeRowKey={popoverItemKey ?? keyboard.focusedKey ?? undefined}
                revealActiveRowOnKeyChangeOnly
              />
            </div>
          </ActivityInboxRowHandlersContext.Provider>
        ) : itemsPending || showApprovals ? null : (
          <ActivityInboxEmpty
            onClearFilters={
              statusFilter !== 'all' || searchQuery.trim().length > 0 ? clearFilters : undefined
            }
            onShowRead={unreadsOnly && hasRows ? () => setUnreadsOnly(false) : undefined}
          />
        )}
      </div>
    </div>
  )
}
