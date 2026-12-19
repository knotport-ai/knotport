import { TopicContext, useChatTopics, type ChatFilter } from './use-chat-topics'
import React, { memo, useEffect, useMemo, useState } from 'react'
import { shallow } from 'zustand/shallow'
import { SidebarFoldBody, useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import type { Worktree } from '../../../../shared/worktree/types'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { getLineageGroupKey } from '../../../../shared/sidebar-list/sections/group-keys'
import {
  folderWorkspaceKey,
  getActiveSidebarWorkspaceId
} from '../../../../shared/workspace/identity/workspace-scope'
import { countLiveBotWorkspaces } from '../../../../shared/bots/bot-sidebar-workspaces'
import { BotRow } from './BotRow'
import { botSidebarListedChats } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { botListsUnderRow } from '../../../../shared/bots/bot-sidebar-tree'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { useBotHomeFrontTab } from './use-bot-sidebar-older-chats'
import { useBotChatInactiveOptions } from './use-bot-inactive-history'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useBotStatusWorkers } from '@/lib/bot-own-work'
import { useBotWorkspaceOrder } from './use-bot-workspace-order'
import { selectIsSleepingWorktree } from '@/components/sidebar/workspace-actions/sleep/use-worktree-sleep-state'
import { useBotWorkerWorkspaces, useLiveWorkspaceStatuses } from './use-bot-worker-statuses'
import { observeBotActiveLine } from './bot-auto-unfold-memory'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { BotSidebarList } from './BotSidebarList'
import {
  BotSidebarDragFrame,
  BotSidebarChildRows,
  type BotSidebarEntryDrag
} from './BotSidebarFrame'

export { BotSidebarDragFrame, BotSidebarChildRows, type BotSidebarEntryDrag }
export { BOT_WORKSPACE_LINE_INDENT } from './BotSidebarFrame'

type BotSidebarEntryProps = {
  bot: Bot
  home: FolderWorkspace
  isActive: boolean
  onOpen: () => void
  drag?: BotSidebarEntryDrag
  beginRename?: boolean
  onBeginRenameConsumed?: () => void
}

/** The list rebuilds `drag` each render, so it compares field by field; the rest by identity. */
function sameEntryProps(prev: BotSidebarEntryProps, next: BotSidebarEntryProps): boolean {
  return (
    shallow({ ...prev, drag: undefined }, { ...next, drag: undefined }) &&
    shallow(prev.drag, next.drag)
  )
}

// Memoized, so a fold, focus or measure in one entry never re-renders the other bots.
export const BotSidebarEntry = memo(function BotSidebarEntry({
  bot,
  home,
  isActive,
  onOpen,
  drag,
  beginRename = false,
  onBeginRenameConsumed
}: BotSidebarEntryProps): React.JSX.Element {
  // A disconnected server's row keeps its place in a drag but can't start one: nothing can save it.
  const offline = useBotHostOffline(bot.hostId)
  const frameDrag = drag && offline ? { ...drag, onPointerDown: ignorePointerDown } : drag
  const groupKey = getLineageGroupKey(folderWorkspaceKey(home.id))
  const folded = useAppStore((s) => s.collapsedGroups.has(groupKey))
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const collapseRevision = useAppStore((s) => s.botSidebarCollapseRevision)
  const [openedAtRevision, setOpenedAtRevision] = useState(0)
  const toggleBot = (): void => {
    if (folded) {
      setOpenedAtRevision(collapseRevision)
    }
    toggleCollapsedGroup(groupKey)
  }
  // Full-page Tasks/Activity views have no open workspace line, as in AttachedWorktreeCards.
  const activeWorktreeId = useAppStore((s) =>
    s.activeView === 'tasks' || s.activeView === 'activity'
      ? null
      : getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
  )
  const activeHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const { childWorktrees, lineageChildrenByParentIdentity } = useBotWorkerWorkspaces(home)
  const ordered = useBotWorkspaceOrder(childWorktrees)
  // The open workspace's line, or the line it is nested under, so that line stays listed too.
  const activeLine = useMemo(() => {
    const active = { worktreeId: activeWorktreeId, hostId: activeHostId }
    return activeWorktreeId
      ? ordered.find(
          (worktree) =>
            isActiveSidebarWorkspace(worktree, active) ||
            lineHoldsActive(worktree, lineageChildrenByParentIdentity, active)
        )
      : undefined
  }, [ordered, lineageChildrenByParentIdentity, activeWorktreeId, activeHostId])
  const hideSleeping = useAppStore((s) => s.botSidebarView.hideSleepingWorkers)
  // Joined ids keep the selector's result stable between unrelated store writes.
  const sleepingIds = useAppStore((s) =>
    hideSleeping
      ? ordered
          .filter((worktree) => worktree !== activeLine && selectIsSleepingWorktree(s, worktree.id))
          .map((worktree) => worktree.id)
          .join('\n')
      : ''
  )
  const workspaces = useMemo(() => {
    if (!sleepingIds) {
      return ordered
    }
    const sleeping = new Set(sleepingIds.split('\n'))
    return ordered.filter((worktree) => !sleeping.has(worktree.id))
  }, [ordered, sleepingIds])
  // The fold lists every worker; its counts are the viewer's own work alone.
  const statusWorkspaces = useBotStatusWorkers(bot, workspaces)
  const workspaceIds = useMemo(
    () => statusWorkspaces.map((worktree) => worktree.id),
    [statusWorkspaces]
  )
  const statuses = useLiveWorkspaceStatuses(workspaceIds)
  const activeLineId = activeLine?.id ?? null
  // Its project lists the line too while Hide bot workspaces is off, so only unfold when the bot is its sole listing.
  const listedOnlyHere = useAppStore((s) => s.hideBotCreatedWorkspaces !== false)
  useEffect(() => {
    // Mounting again with the same active line keeps the fold the owner chose.
    const changed = observeBotActiveLine(groupKey, activeLineId, listedOnlyHere)
    if (
      changed &&
      listedOnlyHere &&
      activeLineId &&
      useAppStore.getState().collapsedGroups.has(groupKey)
    ) {
      toggleCollapsedGroup(groupKey)
    }
  }, [activeLineId, groupKey, listedOnlyHere, toggleCollapsedGroup])
  const singleSession = isBotSingleSession(bot)
  const data = useChatTopics(singleSession || offline ? null : bot)
  const [filter, setFilter] = useState<ChatFilter>('all')
  const topics = useMemo(() => ({ data, filter, setFilter }), [data, filter])
  const listsChildren = !singleSession && botListsUnderRow({ folded, hostDown: offline })
  const showChildren = useSidebarFoldPresence(listsChildren)
  const chatTree = useBotOwnChatTree(showChildren ? bot : null)
  const frontTab = useBotHomeFrontTab(home.id)
  const inactive = useBotChatInactiveOptions(showChildren ? bot : null, frontTab)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const hasActiveVisibleChild = useMemo(() => {
    if (!listsChildren) {
      return false
    }
    if (activeLine !== undefined) {
      return true
    }
    if (
      !frontTab ||
      (frontTab.executionHostId && frontTab.executionHostId !== bot.hostId) ||
      chatTree.state === 'loading' ||
      chatTree.chats.length === 0
    ) {
      return false
    }
    const pinnedSet = pinnedBotChatIds.length > 0 ? new Set(pinnedBotChatIds) : undefined
    return botSidebarListedChats(chatTree.chats, pinnedSet, false, 'desktop', inactive).some(
      (chat) => chat.chatId === frontTab.entityId || chat.liveSessionId === frontTab.entityId
    )
  }, [
    bot.hostId,
    listsChildren,
    activeLine,
    frontTab,
    chatTree.state,
    chatTree.chats,
    pinnedBotChatIds,
    inactive
  ])
  return (
    <TopicContext.Provider value={topics}>
      <BotSidebarDragFrame id={botSidebarEntryKey(bot)} drag={frameDrag}>
        <div data-bot-fold-key={`bot:${botSidebarEntryKey(bot)}`}>
          <BotRow
            bot={bot}
            home={home}
            isActive={isActive}
            hasActiveChild={hasActiveVisibleChild}
            onOpen={onOpen}
            dragHandle={drag !== undefined && !offline}
            beginRename={beginRename}
            onBeginRenameConsumed={onBeginRenameConsumed}
            // A down host's bot or single-session bot is its row alone, so it has nothing to fold.
            fold={
              offline || singleSession
                ? null
                : {
                    folded,
                    total: workspaces.length,
                    counts: countLiveBotWorkspaces(statuses),
                    onToggle: toggleBot
                  }
            }
          />
        </div>
        <SidebarFoldBody open={listsChildren}>
          {showChildren ? (
            <BotSidebarChildRows dimmed={bot.paused} alignChatTree={chatTree.chats.length > 0}>
              <BotSidebarList
                bot={bot}
                chatTree={chatTree}
                workspaces={workspaces}
                allWorkspaces={ordered}
                lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
                activeLine={activeLine}
                showUnassignedWorkspaces={openedAtRevision === collapseRevision}
                onFoldBot={toggleBot}
                onOpen={onOpen}
              />
            </BotSidebarChildRows>
          ) : null}
        </SidebarFoldBody>
      </BotSidebarDragFrame>
    </TopicContext.Provider>
  )
}, sameEntryProps)

function ignorePointerDown(): void {}

/** Whether the open workspace is nested anywhere under `line`. */
function lineHoldsActive(
  line: Worktree,
  childrenByParent: ReadonlyMap<string, Worktree[]>,
  active: { worktreeId: string | null; hostId: ExecutionHostId | null }
): boolean {
  const seen = new Set<string>()
  const queue = [...(childrenByParent.get(getWorktreeHostIdentity(line)) ?? [])]
  for (let index = 0; index < queue.length; index += 1) {
    const child = queue[index]!
    const identity = getWorktreeHostIdentity(child)
    if (seen.has(identity)) {
      continue
    }
    seen.add(identity)
    if (isActiveSidebarWorkspace(child, active)) {
      return true
    }
    queue.push(...(childrenByParent.get(identity) ?? []))
  }
  return false
}
