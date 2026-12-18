// Builds the unread Activity projection for the window and publishes it (`activity-unread-projection`). Mounted
// once, with the inbox open or closed: the rail's bell counts what this publishes (the Dock and menu bar add
// unread conversations to it), and the open inbox lists the very same rows, so none of them can show unread
// the others don't.
import { recomputeOn } from '@/lib/recompute-on'
import React, { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { readBotItemsSeenVersion, subscribeBotItemsSeen } from '@/lib/bot-items-seen'
import { usePeople } from '@/components/people/use-people'
import type { ContactRequestView } from '@/components/people/people-view-model'
import { usePendingConnectorApprovals } from '@/components/bots/items/SharedTaskRequests'
import type { Bot } from '../../../../../shared/bot-types'
import { useAllAgentPaneThreads } from '../threads/use-agent-pane-threads'
import { agentEntriesOf, type AgentEntryCache } from './activity-inbox-agent-entries'
import { assembleActivityInboxEntries } from './activity-inbox-assemble'
import { advanceBotItemCursors, pruneBotItemMarks } from './activity-inbox-bot-item-reads'
import { botOfWorkspace } from './activity-inbox-bot-workspace'
import { readActivityInboxVisit, subscribeActivityInboxOpen } from './activity-inbox-open'
import { ActivityInboxBotItemsReader, useActivityInboxBotSources } from './ActivityInboxBotRows'
import {
  countActivityUnread,
  publishActivityUnreadProjection,
  selectActivityUnreadEntries
} from './activity-unread-projection'
import { useBotItemsByBot } from './use-bot-items-by-bot'

const NO_BOTS: readonly Bot[] = []
const NO_FRIEND_REQUESTS: readonly ContactRequestView[] = []

export function ActivityUnreadProjectionHost(): React.JSX.Element {
  // The open inbox lists read rows past the history budget too; closed, only what can be unread is built.
  const visit = useSyncExternalStore(subscribeActivityInboxOpen, readActivityInboxVisit)
  const { allThreads } = useAllAgentPaneThreads({ inbox: visit !== null })
  const allBots = useSyncExternalStore(subscribeToBotChanges, readBots)
  const botsEnabled = useAppStore(selectBotsEnabled)
  const bots = botsEnabled ? allBots : NO_BOTS
  const sources = useActivityInboxBotSources()
  const people = usePeople()
  const incomingFriendRequests =
    people.snapshot.kind === 'ready' ? people.snapshot.incoming : NO_FRIEND_REQUESTS
  const seenVersion = useSyncExternalStore(subscribeBotItemsSeen, readBotItemsSeenVersion)
  const itemMarks = useAppStore((s) => s.botItemActivityMarks)
  const [itemsByBot, onItems] = useBotItemsByBot()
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
  // Item rows only for bots the count reads (live, unpaused, with items needing you).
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
          openedKey: null,
          accessRequests: sources.requests,
          incomingFriendRequests,
          bots,
          opened: null,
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
      allThreads
    ]
  )
  const unread = useMemo(() => selectActivityUnreadEntries(entries), [entries])
  // Approval cards sit above the rows in the inbox, so the count includes them.
  const approvals = usePendingConnectorApprovals().length
  // A bot whose items are still being read may hold the only rows: the inbox says nothing rather than "caught up".
  const pending = sources.bots.some(({ bot }) => !itemsByBot.get(botRefKey(bot))?.items)

  // Keep the host cursor and the marks in step with what the bots' lists hold now, inbox open or not.
  useEffect(() => {
    // allBots: deleting an uncounted bot leaves the counted set unchanged.
    recomputeOn([seenVersion, allBots], () => {
      advanceBotItemCursors(itemsByBot, countedBotsByKey.values(), itemMarks)
      pruneBotItemMarks(itemsByBot, countedBotsByKey, itemMarks, botsEnabled)
    })
  }, [itemsByBot, countedBotsByKey, itemMarks, seenVersion, botsEnabled, allBots])

  useLayoutEffect(() => {
    publishActivityUnreadProjection({
      entries,
      unread,
      approvals,
      count: countActivityUnread(unread, approvals),
      pending,
      agentEntries,
      hiddenUnread,
      itemsByBot,
      allThreads,
      bots
    })
  }, [
    entries,
    unread,
    approvals,
    pending,
    agentEntries,
    hiddenUnread,
    itemsByBot,
    allThreads,
    bots
  ])

  return (
    <>
      {sources.bots.map(({ bot }) => (
        <ActivityInboxBotItemsReader
          key={botRefKey(bot)}
          bot={bot}
          onItems={onItems}
          visit={visit}
        />
      ))}
    </>
  )
}
