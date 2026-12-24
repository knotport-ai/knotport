import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SidebarSectionHeader } from '@/components/sidebar/SidebarSectionHeader'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useKnownNoBot } from '@/lib/bot-known-no-bot'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { keepClickedRowWhole } from './reveal-bot-sidebar-row'
import { BOTS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { SIDEBAR_BOTS_PANE_MIN_HEIGHT } from '../../../../shared/sidebar-people-groups-height'
import type { BotAgent } from '../../../../shared/bot-types'
import {
  folderWorkspaceKey,
  getActiveSidebarWorkspaceId
} from '../../../../shared/workspace/identity/workspace-scope'
import { botSidebarEntryKey, getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import { BotSidebarEntry } from './BotSidebarEntry'
import { SharedBotRequestRows } from './sharing/SharedBotRequestRows'
import { useSharedBotRequests } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { BotSidebarNewMenu } from './BotSidebarNewMenu'
import { BotSidebarOptionsMenu } from './BotSidebarOptionsMenu'
import { getFolderWorkspaceHostIdentity } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import { useBotHomeWorkers, useBotSidebarArrangement } from './use-bot-sidebar-arrangement'
import { useBotSidebarDrag } from './use-bot-sidebar-drag'

import { LazyImportBotDialog, LazyNewBotDialog } from './lazy-bot-dialogs'
import { BotCollapsedPreview, useBotPreviewFacts } from './BotCollapsedPreview'
import {
  botPreviewSignal,
  summarizeBotPreview
} from '../../../../shared/bots/bot-collapsed-preview'
import { BotSidebarSearchButton, BotSidebarSearchHost } from './BotSidebarSearch'
import { useBotSidebarSearch } from './use-bot-sidebar-search'
import { BotsCollapseAllButton } from './BotsCollapseAllButton'
import { useBotsSidebarReveal } from './bots-sidebar-reveal'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'
import { botSidebarVirtualScrollers } from './bot-sidebar-virtual-scroll'

/** Lists bots from this computer and paired servers in the sidebar; their groups list above, in Groups. */
export function SidebarBotsSection({
  onOpenBot,
  reorderable = false
}: {
  onOpenBot: () => void
  reorderable?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hasRequests = useSharedBotRequests().length > 0
  const bots = useBots()
  const savedCollapsed = useAppStore((s) => s.collapsedGroups.has(BOTS_GROUP_KEY))
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const activeWorkspaceId = useAppStore((s) =>
    s.activeView === 'tasks' ||
    s.activeView === 'activity' ||
    s.activeView === 'contact-chat' ||
    s.activeView === 'group-chat' ||
    selectActiveBotGroupRoomId(s) !== null
      ? null
      : getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
  )
  const groups = useBotGroups()
  const folderWorkspaces = useBotHomeWorkspaces(bots, groups)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [newBotInitialAgent, setNewBotInitialAgent] = useState<BotAgent | undefined>(undefined)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const openNewBot = (): void => {
    setNewBotInitialAgent(undefined)
    setNewMenuOpen(false)
    setNewBotOpen(true)
  }
  const openConnectOpenAiDot = (): void => {
    setNewBotInitialAgent('openai-dots')
    setNewMenuOpen(false)
    setNewBotOpen(true)
  }
  const [importOpen, setImportOpen] = useState(false)
  const [pendingRenameKey, setPendingRenameKey] = useState<string | null>(null)
  // Bots and groups share one saved order and one search; this list draws the bots, Groups the groups.
  const savedEntries = useMemo(
    () => getHostKeyedBotSidebarEntries(bots, groups, folderWorkspaces),
    [bots, groups, folderWorkspaces]
  )
  // Compute home & worker statuses once and share across sorting and folded preview.
  const savedHomes = useMemo(() => savedEntries.map((entry) => entry.home), [savedEntries])
  const savedHomeBots = useMemo(
    () =>
      savedEntries.map((entry) => ({
        home: entry.home,
        bot: entry.kind === 'bot' ? entry.bot : null
      })),
    [savedEntries]
  )
  const savedHomeWorkers = useBotHomeWorkers(savedHomeBots)
  const homeWorkersByHostIdentity = useMemo(
    () =>
      new Map(
        savedHomes.map((home, index) => [
          getFolderWorkspaceHostIdentity(home),
          savedHomeWorkers[index]!
        ])
      ),
    [savedHomes, savedHomeWorkers]
  )
  const savedRows = useMemo(
    () => savedEntries.flatMap((entry) => (entry.kind === 'bot' ? [entry] : [])),
    [savedEntries]
  )
  const savedFacts = useBotPreviewFacts(savedRows, homeWorkersByHostIdentity)
  // Hide sleeping bots keeps the open bot, as the projects' Hide sleeping keeps the open workspace.
  const asleepIds = useMemo(
    () =>
      new Set(
        savedFacts
          .filter(
            (fact) =>
              botPreviewSignal(fact) === null &&
              activeWorkspaceId !== folderWorkspaceKey(fact.home.id) &&
              !homeWorkersByHostIdentity
                .get(getFolderWorkspaceHostIdentity(fact.home))
                ?.workers.some((worker) => worker.id === activeWorkspaceId)
          )
          .map((fact) => botSidebarEntryKey(fact.bot))
      ),
    [savedFacts, activeWorkspaceId, homeWorkersByHostIdentity]
  )
  const entries = useBotSidebarArrangement(savedEntries, savedHomeWorkers, asleepIds)
  const rows = useMemo(
    () => entries.flatMap((entry) => (entry.kind === 'bot' ? [entry] : [])),
    [entries]
  )
  const listRef = useRef<HTMLDivElement>(null)
  // Search shows the list in place and nothing drags while it is open. Its toggle lives only in the
  // unfolded header, so a search always starts unfolded.
  const search = useBotSidebarSearch({ listRef, savedEntries, onOpenBot })
  const searchOpen = search.open
  // Only the saved order can be dragged, as for workspaces.
  const draggable = useAppStore((s) => s.botSidebarView.sortBy === 'manual') && !searchOpen
  const hasEntries = savedEntries.length > 0
  // The first-bot card (whose Skip turns bots off) waits until every host has answered this session
  // with no bot: a list loading or kept from before, a failed read or a homeless bot never offers it.
  const knownNoBot = useKnownNoBot(!hasEntries)
  // Folds even while empty, so the onboarding card can be put away. A fold landing mid-search
  // (another writer) still leaves the results showing until the search ends.
  const collapsed = savedCollapsed && !searchOpen
  const bodyMounted = !collapsed
  const scrollBeforeFold = useRef(0)
  useLayoutEffect(() => {
    if (!collapsed && listRef.current) {
      listRef.current.scrollTop = scrollBeforeFold.current
    }
  }, [collapsed])
  // The + menu unmounts with the folded header's controls; a fold it didn't see must not reopen it on unfold.
  if (collapsed && newMenuOpen) {
    setNewMenuOpen(false)
  }
  const facts = useMemo(() => {
    const factById = new Map(savedFacts.map((fact) => [botSidebarEntryKey(fact.bot), fact]))
    return entries.flatMap((entry) => factById.get(entry.id) ?? [])
  }, [savedFacts, entries])
  const preview = summarizeBotPreview(facts)
  const drag = useBotSidebarDrag(rows, listRef)
  const listShown = !collapsed && rows.length > 0
  const reveal = useBotsSidebarReveal(listRef, listShown, savedEntries, search.endForReveal, 'bot')
  const collapseChats = (): void => {
    reveal.cancel()
    useAppStore.getState().collapseBotSidebarChats()
  }
  const handleRenameFromPreview = useCallback(
    (entryKey: string) => {
      setPendingRenameKey(entryKey)
      if (useAppStore.getState().collapsedGroups.has(BOTS_GROUP_KEY)) {
        toggleCollapsedGroup(BOTS_GROUP_KEY)
      }
    },
    [toggleCollapsedGroup]
  )
  if (pendingRenameKey !== null && !entries.some((entry) => entry.id === pendingRenameKey)) {
    setPendingRenameKey(null)
  }
  useLayoutEffect(() => {
    if (!pendingRenameKey || collapsed || !listRef.current) {
      return
    }
    botSidebarVirtualScrollers.get(listRef.current)?.(pendingRenameKey)
  }, [pendingRenameKey, collapsed])
  const toggleBots = (): void => {
    if (!search.endForFold()) {
      if (!collapsed) {
        scrollBeforeFold.current = listRef.current?.scrollTop ?? 0
      }
      toggleCollapsedGroup(BOTS_GROUP_KEY)
    }
  }
  const collapseLabel = collapsed
    ? t('bots.section.expand', 'Expand Bots')
    : t('bots.section.collapse', 'Collapse Bots')

  return (
    <div
      data-sidebar-bots-pane=""
      className={cn(
        'flex flex-col',
        collapsed ? 'min-h-10 shrink-0' : 'flex-1',
        !searchOpen && 'max-h-max'
      )}
      // The compact search input is 28px tall with 10px of vertical padding.
      style={
        collapsed ? undefined : { minHeight: SIDEBAR_BOTS_PANE_MIN_HEIGHT + (searchOpen ? 38 : 0) }
      }
    >
      {/* Each folded face is a button of its own above the shared fold button. */}
      <SidebarSectionHeader
        title={t('bots.section.title', 'Bots')}
        sectionId="bots"
        reorderable={reorderable}
        fold={{
          collapsed,
          label: t(
            'bots.section.summary',
            '{{action}}, {{total}} bots, {{attention}} need you, {{unread}} unread, {{working}} working',
            {
              action: collapseLabel,
              total: preview.total,
              attention: preview.attention,
              unread: preview.unread,
              working: preview.working
            }
          ),
          tooltip: collapseLabel,
          onToggle: toggleBots
        }}
        titleAccessory={
          !collapsed && hasEntries && !searchOpen ? (
            <BotsCollapseAllButton onCollapse={collapseChats} />
          ) : null
        }
        summary={
          collapsed ? (
            <BotCollapsedPreview
              facts={facts}
              onOpenBot={onOpenBot}
              onRenameBot={handleRenameFromPreview}
            />
          ) : null
        }
        actions={
          collapsed ? null : (
            <>
              {hasEntries ? (
                <BotSidebarSearchButton
                  open={searchOpen}
                  buttonRef={search.buttonRef}
                  onToggle={search.toggleOpen}
                />
              ) : null}
              {hasEntries ? <BotSidebarOptionsMenu entries={savedEntries} /> : null}
              <BotSidebarNewMenu
                open={newMenuOpen}
                onOpenChange={setNewMenuOpen}
                onNewBot={openNewBot}
                onConnectOpenAiDot={openConnectOpenAiDot}
                onImport={() => setImportOpen(true)}
              />
            </>
          )
        }
      />
      <div
        data-section-fold-key="bots-list"
        className={cn(
          'isolate flex min-h-0 flex-col overflow-hidden',
          collapsed ? 'h-0' : 'flex-1'
        )}
        inert={collapsed || undefined}
        aria-hidden={collapsed || undefined}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <BotSidebarSearchHost
            open={searchOpen}
            regionRef={search.regionRef}
            panel={{
              entries,
              allEntries: savedEntries,
              bots,
              onSelect: search.select,
              onSupersede: search.supersede,
              onCancel: search.cancel
            }}
          >
            <BotsRevealProvider value={reveal}>
              <div
                ref={listRef}
                data-bot-sidebar-list={BOTS_GROUP_KEY}
                onClick={keepClickedRowWhole}
                data-sidebar-motion="sidebar-rows"
                className={cn(
                  'bot-sidebar-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
                  (rows.length > 0 || hasRequests) && 'py-1 pl-1'
                )}
              >
                {/* Shares offered to this account sit first, where each agent will join the list. */}
                {!bodyMounted ? null : <SharedBotRequestRows />}
                {/* A room kept after its last bot went still lists, so it can be opened or deleted. */}
                {savedRows.length > 0 && rows.length === 0 ? (
                  !bodyMounted ? null : (
                    <div className="px-4 text-xs text-muted-foreground">
                      {t('bots.options.noneMatch', 'No bots match these filters.')}
                    </div>
                  )
                ) : rows.length === 0 ? (
                  !bodyMounted || hasRequests || !knownNoBot ? null : (
                    <SidebarBotsEmptyState onNewBot={openNewBot} />
                  )
                ) : !bodyMounted ? null : (
                  <>
                    <BotSidebarVirtualRows
                      entries={rows}
                      draggingId={drag.draggingId}
                      revealId={pendingRenameKey ?? reveal.request?.target.entryKey}
                      renderEntry={(entry, index) => (
                        <BotSidebarEntry
                          bot={entry.bot}
                          home={entry.home}
                          isActive={activeWorkspaceId === folderWorkspaceKey(entry.home.id)}
                          onOpen={onOpenBot}
                          drag={draggable ? drag.rowDrag(entry.id, index) : undefined}
                          beginRename={pendingRenameKey === entry.id}
                          // Only the renaming row gets one, so the memoized others see no new prop.
                          onBeginRenameConsumed={
                            pendingRenameKey === entry.id
                              ? () =>
                                  setPendingRenameKey((current) =>
                                    current === entry.id ? null : current
                                  )
                              : undefined
                          }
                        />
                      )}
                    />
                    {drag.indicator}
                  </>
                )}
              </div>
            </BotsRevealProvider>
          </BotSidebarSearchHost>
        </div>
      </div>
      {newBotOpen ? (
        <LazyNewBotDialog
          open={newBotOpen}
          initialAgent={newBotInitialAgent}
          onOpenChange={(next) => {
            setNewBotOpen(next)
            if (!next) {
              setNewBotInitialAgent(undefined)
            }
          }}
          onCreated={onOpenBot}
          onImport={() => setImportOpen(true)}
        />
      ) : null}
      {importOpen ? (
        <LazyImportBotDialog open={importOpen} onOpenChange={setImportOpen} onCreated={onOpenBot} />
      ) : null}
    </div>
  )
}
