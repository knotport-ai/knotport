// Activity with the app rail on: one flat list of notifications, unread above read, newest first in each. Read rows
// stay, at a lighter title weight, until you clear them; Unreads hides read news but keeps to-dos and every bot
// item still in Needs you. Never a monitor of what is running.
import { recomputeOn } from '@/lib/recompute-on'
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/store'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useTranslate } from '@/i18n/use-translate'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { readBotItemsSeenVersion, subscribeBotItemsSeen } from '@/lib/bot-items-seen'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import { getFocusedAgentPaneKeyForWorktree } from '@/components/sidebar/workspace-card/activity/focused-agent-row-highlight'
import type { ThreadReadFilter } from '../../../../../shared/agent-status/presentation/agents-view-thread-filters'
import { useAllAgentPaneThreads } from '../threads/use-agent-pane-threads'
import { useActivityThreadActionBindings } from '../thread-list/use-activity-thread-action-bindings'
import type { Bot } from '../../../../../shared/bot-types'
import { botOfWorkspace } from './activity-inbox-bot-workspace'
import { agentEntriesOf, type AgentEntryCache } from './activity-inbox-agent-entries'
import { ActivityInboxBotItemsReader, useActivityInboxBotSources } from './ActivityInboxBotRows'
import { ActivityInboxEntryRow, type ActivityInboxEntry } from './activity-inbox-entries'
import {
  assembleActivityInboxEntries,
  summarizePickedActivityEntries
} from './activity-inbox-assemble'
import {
  SharedTaskRequests,
  usePendingConnectorApprovals
} from '../../bots/items/SharedTaskRequests'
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
import {
  advanceBotItemCursors,
  pruneBotItemMarks,
  type ItemEntry
} from './activity-inbox-bot-item-reads'
import { holdActivityInboxOpen } from './activity-inbox-open'
import { isActivityInboxEntryNews } from './activity-inbox-entry-state'
import {
  createActivityInboxSelection,
  useActivityInboxPickedKeys
} from './activity-inbox-selection'
import { useActivityInboxKeyboard } from './use-activity-inbox-keyboard'
import { useBotItemsByBot } from './use-bot-items-by-bot'
import { usePeople } from '@/components/people/use-people'
import type { ContactRequestView } from '@/components/people/people-view-model'
import {
  NO_ACTIVITY_INBOX_RANKS,
  orderActivityInboxEntries,
  sameActivityInboxRanks,
  type ActivityInboxRanks
} from './activity-inbox-order'

const NO_BOTS: readonly Bot[] = []
const NO_FRIEND_REQUESTS: readonly ContactRequestView[] = []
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
  const { storeData, allThreads } = useAllAgentPaneThreads({ inbox: true })
  const allBots = useSyncExternalStore(subscribeToBotChanges, readBots)
  const botsEnabled = useAppStore(selectBotsEnabled)
  const bots = botsEnabled ? allBots : NO_BOTS
  const sources = useActivityInboxBotSources()
  const people = usePeople()
  const incomingFriendRequests =
    people.snapshot.kind === 'ready' ? people.snapshot.incoming : NO_FRIEND_REQUESTS
  const seenVersion = useSyncExternalStore(subscribeBotItemsSeen, readBotItemsSeenVersion)
  const itemMarks = useAppStore((s) => s.botItemActivityMarks)
  const [opened, setOpened] = useState<ActivityInboxEntry | null>(null)
  const [popoverItem, setPopoverItem] = useState<{ key: string; worktreeId: string | null } | null>(
    null
  )
  const openedKey = opened?.key ?? null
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
  const [itemsByBot, onItems] = useBotItemsByBot()
  useEffect(holdActivityInboxOpen, [])
  const lineage = useAppStoreWithHostStatuses(selectSidebarLineageParentIdentities)
  const folders = useAppStore(selectFolderWorkspaces)
  const worktreeRows = useAppStore(selectWorktreesByRepo)
  const detectedRows = useAppStore(selectDetectedWorktreesByRepo)
  // One status change rebuilds one entry: unchanged threads keep their object, and so their cached entry.
  const agentEntryCache = useMemo<AgentEntryCache>(
    () => recomputeOn([bots, lineage, folders, worktreeRows, detectedRows], () => new WeakMap()),
    [bots, lineage, folders, worktreeRows, detectedRows]
  )
  const { entries: agentEntries, hiddenUnread } = useMemo(
    () => agentEntriesOf(allThreads, bots, agentEntryCache),
    [allThreads, bots, agentEntryCache]
  )
  // Item rows only for bots the dot counts (live, unpaused, with items needing you).
  const countedBotsByKey = useMemo(
    () => new Map(sources.bots.map(({ bot }) => [botRefKey(bot), bot])),
    [sources.bots]
  )
  const entries = useMemo(
    () =>
      recomputeOn([seenVersion], () =>
        assembleActivityInboxEntries({
          agentEntries,
          itemsByBot,
          countedBotsByKey,
          itemMarks,
          openedKey,
          accessRequests: sources.requests,
          incomingFriendRequests,
          bots,
          opened,
          allThreads,
          botOfThread: (thread) => botOfWorkspace(useAppStore.getState(), bots, thread.worktree)
        })
      ),
    [
      agentEntries,
      itemsByBot,
      countedBotsByKey,
      itemMarks,
      seenVersion,
      sources.requests,
      incomingFriendRequests,
      bots,
      opened,
      openedKey,
      allThreads
    ]
  )

  // Keep the host cursor and the marks in step with what the bots' lists hold now.
  useEffect(() => {
    // allBots: deleting an uncounted bot leaves the counted set unchanged.
    recomputeOn([seenVersion, allBots], () => {
      advanceBotItemCursors(itemsByBot, countedBotsByKey.values(), itemMarks)
      pruneBotItemMarks(itemsByBot, countedBotsByKey, itemMarks, botsEnabled)
    })
  }, [itemsByBot, countedBotsByKey, itemMarks, seenVersion, botsEnabled, allBots])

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
  // To-dos are left alone: an agent blocked on you stays unread until you open it or answer it.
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
    acknowledgeAgents: storeData.acknowledgeAgents,
    unacknowledgeAgents: storeData.unacknowledgeAgents
  })
  const unreadItemRows = useMemo(
    () =>
      entries.filter(
        (entry): entry is ItemEntry =>
          entry.kind === 'item' && !entry.gone && !entry.todo && !entry.read
      ),
    [entries]
  )
  // To-dos (access requests, an older host's items) are left alone by Mark all read, so they never keep it enabled.
  const hasUnread = threadActions.hasUnreadThreads || unreadItemRows.length > 0

  const actions = useActivityInboxActions({
    entries,
    shownEntries,
    itemsByBot,
    unreadItemRows,
    threadActions,
    selection,
    keepListed,
    openedKey,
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
  const itemsPending = sources.bots.some(({ bot }) => !itemsByBot.get(botRefKey(bot))?.items)
  const connectorApprovals = usePendingConnectorApprovals()
  const showApprovals =
    connectorApprovals.length > 0 && statusFilter === 'all' && !searchQuery.trim()
  const hasRows = entries.length > 0 || showApprovals
  const headerActions = actionsTarget
    ? createPortal(
        <ActivityInboxMarkAllRead disabled={!hasUnread} onMarkAllRead={actions.markAllRead} />,
        actionsTarget
      )
    : null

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
        approvals={showApprovals ? connectorApprovals.length : 0}
        rows={shownEntries}
        target={countTarget}
        pending={itemsPending}
      />
      {sources.bots.map(({ bot }) => (
        <ActivityInboxBotItemsReader key={botRefKey(bot)} bot={bot} onItems={onItems} />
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
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pt-1.5 pb-2 outline-none scrollbar-sleek"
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
