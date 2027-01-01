import React, { useEffect, useMemo, useRef, useState } from 'react'
import { SidebarPageHeader } from '@/components/sidebar/pages/SidebarPageHeader'
import { usePublishSidebarBotSignals } from '@/components/sidebar/pages/sidebar-bot-signals'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBots, useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import {
  useBotCatalogLoadFailed,
  useBotCatalogRefused,
  useBotCountKnown,
  useKnownNoBot
} from '@/lib/bot-known-no-bot'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { keepClickedRowWhole } from './reveal-bot-sidebar-row'
import {
  BOTS_GROUP_KEY,
  getLineageGroupKey
} from '../../../../shared/sidebar-list/sections/group-keys'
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
import { useBotPreviewFacts } from './use-bot-preview-facts'
import {
  botPreviewSignal,
  summarizeBotPreview
} from '../../../../shared/bots/bot-collapsed-preview'
import { pruneBotAutoUnfoldMemory } from './bot-auto-unfold-memory'
import { pruneBotSidebarPaging } from './bot-sidebar-paging'
import { pruneBotSidebarOlderChats } from './use-bot-sidebar-older-chats'
import { BotsCollapseAllButton } from './BotsCollapseAllButton'
import { useBotsSidebarReveal } from './bots-sidebar-reveal'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'

const noop = (): void => {}

/** The sidebar's Bots page: bots from this computer and paired servers. Their groups list on the Groups page. */
export function SidebarBotsSection({ onOpenBot }: { onOpenBot: () => void }): React.JSX.Element {
  const t = useTranslate()
  const hasRequests = useSharedBotRequests().length > 0
  const bots = useBots()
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
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const openNewBot = (): void => {
    setNewMenuOpen(false)
    setNewBotOpen(true)
  }
  const [importOpen, setImportOpen] = useState(false)
  // Bots and groups share one saved order and one search; this list draws the bots, Groups the groups.
  const savedEntries = useMemo(
    () => getHostKeyedBotSidebarEntries(bots, groups, folderWorkspaces),
    [bots, groups, folderWorkspaces]
  )
  // Compute home & worker statuses once and share across sorting, the page's summary and the favorites.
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
  // Only the saved order can be dragged, as for workspaces.
  const draggable = useAppStore((s) => s.botSidebarView.sortBy === 'manual')
  const hasEntries = savedEntries.length > 0
  // The first-bot card (whose Skip turns bots off) waits until every host has answered this session
  // with no bot: a list loading or kept from before, a failed read or a homeless bot never offers it.
  const knownNoBot = useKnownNoBot(!hasEntries)
  const botCatalogFailed = useBotCatalogLoadFailed(!hasEntries)
  // Only a refused read says so with Try again, which reads connected computers; one away stays blank.
  const botCatalogRefused = useBotCatalogRefused(!hasEntries)
  // The page's count waits until every host's bots are known, so it never counts only those read so far.
  const countKnown = useBotCountKnown(hasEntries)
  const [retryingBots, setRetryingBots] = useState(false)
  const facts = useMemo(() => {
    const factById = new Map(savedFacts.map((fact) => [botSidebarEntryKey(fact.bot), fact]))
    return entries.flatMap((entry) => factById.get(entry.id) ?? [])
  }, [savedFacts, entries])
  const preview = summarizeBotPreview(facts)
  usePublishSidebarBotSignals(savedFacts)
  useForgetRemovedBots(savedEntries)
  const drag = useBotSidebarDrag(rows, listRef)
  const reveal = useBotsSidebarReveal(listRef, rows.length > 0, savedEntries, noop, 'bot')
  const collapseChats = (): void => {
    reveal.cancel()
    useAppStore.getState().collapseBotSidebarChats()
  }
  const count = (total: number): string =>
    total === 1
      ? t('sidebar.pages.oneBot', '1 bot')
      : t('sidebar.pages.bots', '{{count}} bots', { count: total })
  const loadingRows = (
    <div
      role="status"
      aria-label={t('emptyState.start.loadingBots', 'Loading bots')}
      className="space-y-1.5 px-2 py-1"
    >
      <Skeleton shape="control" className="h-9 w-full" />
      <Skeleton shape="control" className="h-9 w-full" />
      <Skeleton shape="control" className="h-9 w-full" />
    </div>
  )
  return (
    <div data-sidebar-bots-pane="" className="flex min-h-0 flex-1 flex-col">
      <SidebarPageHeader
        summary={
          !hasEntries || !countKnown
            ? null
            : preview.working > 0
              ? t('sidebar.pages.botsWorking', '{{bots}} · {{working}} working', {
                  bots: count(preview.total),
                  working: preview.working
                })
              : count(preview.total)
        }
      >
        {hasEntries ? (
          <>
            <BotsCollapseAllButton onCollapse={collapseChats} />
            <BotSidebarOptionsMenu entries={savedEntries} />
          </>
        ) : null}
        <BotSidebarNewMenu
          open={newMenuOpen}
          onOpenChange={setNewMenuOpen}
          onNewBot={openNewBot}
          onImport={() => setImportOpen(true)}
        />
      </SidebarPageHeader>
      <BotsRevealProvider value={reveal}>
        <div
          ref={listRef}
          data-bot-sidebar-list={BOTS_GROUP_KEY}
          onClick={keepClickedRowWhole}
          data-sidebar-motion="sidebar-rows"
          className={cn(
            'bot-sidebar-scrollbar relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
            (rows.length > 0 || hasRequests) && 'pb-2 pl-1'
          )}
        >
          {/* Shares offered to this account sit first, where each agent will join the list. */}
          <SharedBotRequestRows />
          {/* A room kept after its last bot went still lists, so it can be opened or deleted. */}
          {savedRows.length > 0 && rows.length === 0 ? (
            // A computer still listing may bring a bot that matches: no "none match" until all have.
            countKnown ? (
              <div className="px-4 text-xs text-muted-foreground">
                {t('bots.options.noneMatch', 'No bots match these filters.')}
              </div>
            ) : (
              loadingRows
            )
          ) : rows.length === 0 ? (
            hasRequests ? null : botCatalogRefused ? (
              <EmptyState
                size="row"
                kind="failed"
                title={t('emptyState.startPage.loadFailed', 'Couldn’t load bots')}
                primaryAction={{
                  retry: true,
                  busy: retryingBots,
                  onClick: () => {
                    setRetryingBots(true)
                    void refreshBots().finally(() => setRetryingBots(false))
                  }
                }}
              />
            ) : botCatalogFailed ? null : !knownNoBot ? (
              loadingRows
            ) : (
              <SidebarBotsEmptyState onNewBot={openNewBot} />
            )
          ) : (
            <>
              <BotSidebarVirtualRows
                entries={rows}
                draggingId={drag.draggingId}
                revealId={reveal.request?.target.entryKey}
                renderEntry={(entry, index) => (
                  <BotSidebarEntry
                    bot={entry.bot}
                    home={entry.home}
                    isActive={activeWorkspaceId === folderWorkspaceKey(entry.home.id)}
                    onOpen={onOpenBot}
                    drag={draggable ? drag.rowDrag(entry.id, index) : undefined}
                  />
                )}
              />
              {drag.indicator}
            </>
          )}
        </div>
      </BotsRevealProvider>
      {newBotOpen ? (
        <LazyNewBotDialog
          open={newBotOpen}
          onOpenChange={setNewBotOpen}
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

/** Forgets what removed bots last showed, so the lists' memories do not grow. */
function useForgetRemovedBots(
  entries: readonly { kind: 'bot' | 'group'; id: string; home: { id: string } }[]
): void {
  useEffect(() => {
    const live = new Set(entries.map((entry) => entry.id))
    pruneBotSidebarPaging(live)
    pruneBotSidebarOlderChats(live)
    pruneBotAutoUnfoldMemory(
      new Set(
        entries.flatMap((entry) =>
          entry.kind === 'bot' ? [getLineageGroupKey(folderWorkspaceKey(entry.home.id))] : []
        )
      )
    )
  }, [entries])
}
