import React, { memo, useEffect, useMemo, useState } from 'react'
import { shallow } from 'zustand/shallow'
import { ChevronDown, GitBranch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { SidebarFoldBody, useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { selectDrawsNewWorktreeCards } from '@/store/appearance/worktree-card-style'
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
import {
  capBotWorkspaceLines,
  countLiveBotWorkspaces
} from '../../../../shared/bots/bot-sidebar-workspaces'
import { ROOT_PROJECT_GROUP_HEADER_BUCKET } from '@/components/sidebar/worktree-list/drag/project-group-header-drop'
import { botChatViewer } from './bot-chat-viewer'
import { openBotChats } from './open-bot-chats'
import { BotRow } from './BotRow'
import { BotSidebarChats } from './BotSidebarChats'
import { botSidebarListedChats } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { botListsUnderRow } from '../../../../shared/bots/bot-sidebar-tree'
import { useBotOwnChatTree, type BotChatTree } from './use-bot-chat-tree'
import { useBotHomeFrontTab } from './use-bot-sidebar-older-chats'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useBotStatusWorkers } from '@/lib/bot-own-work'
import { useBotWorkspaceOrder } from './use-bot-workspace-order'
import { selectIsSleepingWorktree } from '@/components/sidebar/workspace-actions/sleep/use-worktree-sleep-state'
import { useBotWorkerWorkspaces, useLiveWorkspaceStatuses } from './use-bot-worker-statuses'
import { observeBotActiveLine } from './bot-auto-unfold-memory'
import { useBotSidebarPaging } from './bot-sidebar-paging'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { useBotSidebarExtraWorkspaces } from './use-bot-sidebar-extra-workspaces'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useBotsRevealRequest, useBotsRevealSettle } from './bots-sidebar-reveal-context'

// The bot row's status lane and gap, so a line's status glyph lands under the bot's avatar.
export const BOT_WORKSPACE_LINE_INDENT = 19
// The new card style's wider lane; the line itself is always a Compact card.
const BOT_WORKSPACE_LINE_INDENT_NEW_CARD = 27
// Bot row padding, avatar and gap, plus its border. The row margin equals the chat's leading padding.
const BOT_CHAT_TREE_INDENT = 'calc(var(--spacing) * (1.25 + 8 + 2) + 1px)'

/** A bot's row with the workspaces its workers made, one Compact line each under the bot's avatar. */
/** The Bots section's reorder, which measures each entry, workspaces included, by these attributes. */
export type BotSidebarEntryDrag = {
  index: number
  dragging: boolean
  /** Some bot is dragging, so rows slide to their drop offsets. */
  settling: boolean
  /** How far this row slides to open the drop gap. */
  offset: number
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
}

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
  const listsChildren = !singleSession && botListsUnderRow({ folded, hostDown: offline })
  const showChildren = useSidebarFoldPresence(listsChildren)
  const chatTree = useBotOwnChatTree(showChildren ? bot : null)
  const frontTab = useBotHomeFrontTab(home.id)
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
    return botSidebarListedChats(chatTree.chats, pinnedSet).some(
      (chat) => chat.chatId === frontTab.entityId || chat.liveSessionId === frontTab.entityId
    )
  }, [
    bot.hostId,
    listsChildren,
    activeLine,
    frontTab,
    chatTree.state,
    chatTree.chats,
    pinnedBotChatIds
  ])
  return (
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
  )
}, sameEntryProps)

/** What an unfolded bot or group lists under its header. */
export function BotSidebarChildRows({
  dimmed = false,
  alignChatTree = false,
  children
}: {
  dimmed?: boolean
  alignChatTree?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const newCardStyle = useAppStore(selectDrawsNewWorktreeCards)
  const marginLeft = newCardStyle ? BOT_WORKSPACE_LINE_INDENT_NEW_CARD : BOT_WORKSPACE_LINE_INDENT
  return (
    <div
      className={cn(
        // Nested workspace rows' spacing, so a selected row's highlight clears its neighbours.
        'flex flex-col gap-1 transition-opacity duration-200',
        dimmed && 'opacity-60'
      )}
      style={alignChatTree ? { marginInlineStart: BOT_CHAT_TREE_INDENT } : { marginLeft }}
    >
      {children}
    </div>
  )
}

/** An unfolded bot's chats with their workspaces; with no chats read, its workspaces flat.
 *  Nothing until the first read lands, so the workers never flash unfolded before their folded chats. */
function BotSidebarList({
  bot,
  chatTree,
  workspaces,
  allWorkspaces,
  lineageChildrenByParentIdentity,
  activeLine,
  showUnassignedWorkspaces,
  onFoldBot,
  onOpen
}: {
  bot: Bot
  chatTree: BotChatTree
  workspaces: Worktree[]
  /** Every worker line, sleeping ones too, for what the fold of old chats must see. */
  allWorkspaces: readonly Worktree[]
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  activeLine: Worktree | undefined
  showUnassignedWorkspaces: boolean
  onFoldBot: () => void
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const extraWorkspaces = useBotSidebarExtraWorkspaces(bot, allWorkspaces, chatTree)
  const resolvedWorkspaces = useMemo(
    () => (extraWorkspaces.length === 0 ? workspaces : [...workspaces, ...extraWorkspaces]),
    [workspaces, extraWorkspaces]
  )
  const resolvedAllWorkspaces = useMemo(
    () => (extraWorkspaces.length === 0 ? allWorkspaces : [...allWorkspaces, ...extraWorkspaces]),
    [allWorkspaces, extraWorkspaces]
  )
  const viewer = useAppStore(botChatViewer)
  const entryKey = botSidebarEntryKey(bot)
  const reveal = useBotsRevealRequest(entryKey)
  const showUnassigned = showUnassignedWorkspaces || Boolean(reveal?.target.worker)
  const {
    showAllWorkspaces,
    toggleWorkspaces,
    chatSteps,
    setChatSteps,
    showOlderChats,
    toggleOlderChats
  } = useBotSidebarPaging(entryKey, viewer)
  // Once the host answers (or can't), the rows a reveal waits for are as listed as they will get.
  useBotsRevealSettle(entryKey, chatTree.state !== 'loading')
  if (chatTree.state === 'loading') {
    return (
      <span className="text-2xs text-muted-foreground">
        {t('bots.chats.loading', 'Loading chats…')}
      </span>
    )
  }
  const recovery =
    chatTree.state === 'failed' || chatTree.refreshFailed || chatTree.tabsUnavailable ? (
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-2 text-2xs text-muted-foreground"
      >
        <span>
          {chatTree.tabsUnavailable
            ? t('bots.chats.tabsUnavailable', "Couldn't refresh tabs.")
            : t('bots.chats.readFailed', "Couldn't read this bot's chats.")}
        </span>
        <Button variant="link" size="inlineText" onClick={chatTree.retry}>
          {t('bots.chats.searchRetry', 'Try again')}
        </Button>
        <Button variant="link" size="inlineText" onClick={() => openBotChats(bot)}>
          {t('bots.chats.all', 'All chats')}
        </Button>
      </div>
    ) : null
  if (chatTree.chats.length > 0) {
    return (
      <>
        <BotSidebarChats
          key={viewer}
          bot={bot}
          tree={chatTree}
          workspaces={resolvedWorkspaces}
          allWorkspaces={resolvedAllWorkspaces}
          lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
          activeLine={activeLine}
          showUnassignedWorkspaces={showUnassigned}
          steps={chatSteps}
          onStep={setChatSteps}
          showOlder={showOlderChats}
          onToggleOlder={toggleOlderChats}
          onOpen={onOpen}
        />
        {recovery}
      </>
    )
  }
  if (workspaces.length === 0 || !showUnassigned) {
    return recovery
  }
  const capped = capBotWorkspaceLines(workspaces, activeLine)
  const shown = showAllWorkspaces ? workspaces : capped.visible
  return (
    <>
      {recovery}
      {/* Names the lines as workspaces, so they don't read as the bot's chat threads; clicking folds them. */}
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-1 self-start rounded-sm pt-0.5 pb-px pl-1 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-expanded
        onClick={onFoldBot}
      >
        <GitBranch className="size-2.5 shrink-0" />
        <span className="truncate">
          {t('bots.workspaces.heading', 'Workspaces · {{total}}', {
            total: workspaces.length
          })}
        </span>
        <ChevronDown className="size-2.5 shrink-0" />
      </button>
      <AttachedWorktreeCards
        roots={shown}
        lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
        compactLine
        lineOwnerHostId={bot.hostId}
        onOpen={onOpen}
      />
      {capped.hiddenCount > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="ml-1 self-start"
          onClick={toggleWorkspaces}
        >
          <span className="text-muted-foreground">
            {showAllWorkspaces
              ? t('bots.workspaces.showFewer', 'Show fewer')
              : t('bots.workspaces.showMore', 'Show {{count}} more', {
                  count: capped.hiddenCount
                })}
          </span>
        </Button>
      ) : null}
    </>
  )
}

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

/** One entry of the Bots or Groups section's reorder; the drag measures this frame. */
export function BotSidebarDragFrame({
  id,
  drag,
  children
}: {
  id: string
  drag: BotSidebarEntryDrag | undefined
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col',
        // The floating copy is the affordance, as for a dragged workspace row.
        drag?.dragging && 'pointer-events-none opacity-0'
      )}
      data-bot-sidebar-entry={id}
      data-project-group-header-id={drag ? id : undefined}
      data-project-group-header-index={drag?.index}
      data-project-group-header-bucket={drag ? ROOT_PROJECT_GROUP_HEADER_BUCKET : undefined}
      onPointerDown={drag?.onPointerDown}
    >
      {/* Only the content slides, so the drag keeps measuring the frame where it stands. */}
      <div
        className={cn(
          'flex flex-col',
          drag?.settling && 'transition-transform duration-150 ease-out will-change-transform'
        )}
        style={drag?.offset ? { transform: `translateY(${drag.offset}px)` } : undefined}
      >
        {children}
      </div>
    </div>
  )
}
