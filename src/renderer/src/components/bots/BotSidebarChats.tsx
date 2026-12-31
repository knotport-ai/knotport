import { useOlderChatFocus } from './use-older-chat-focus'
import { useSidebarTopics } from './use-chat-topics'
import { matchesFilter, topicRows } from './BotTopicRows'
import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botChatFoldKey } from '../../../../shared/bots/bot-chat-tree'
import {
  botLiveWorkspaceIds,
  botSidebarListedChats,
  isOrdinaryBotChat
} from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  buildBotSidebarTree,
  type BotSidebarChatView
} from '../../../../shared/bots/bot-sidebar-tree'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotSidebarChat } from './BotSidebarChatRow'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { BotSidebarGroupRooms } from './BotSidebarGroupRooms'
import type { BotChatTree } from './use-bot-chat-tree'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { useBotsRevealRequest } from './bots-sidebar-reveal-context'
import { BotSidebarOlderToggle } from './BotSidebarOlderChats'
import { BotSidebarHomeHistory } from './BotSidebarHomeHistory'
import { openBotChats } from './open-bot-chats'
import { summarizeChatGroupActivity } from './BotChatGroupActivity'
import { VirtualBotChatRows } from './VirtualBotChatRows'
import {
  useBotHomeFrontTab,
  useBotSidebarOlderChats,
  useListHold
} from './use-bot-sidebar-older-chats'
import { useBotChatInactiveOptions } from './use-bot-inactive-history'
import { useActiveBotWorkspace, useBotWorkspaceNesting } from './use-bot-nested-lines'
import { usePersistRevivedBotChatGroups } from './use-revived-bot-chat-groups'

/** Not a chat id: chat ids are session ids. */
const OLDER_TOGGLE_KEY = '\u0000older-toggle'
const GROUPS_KEY = '\u0000groups'

/** The bot's open chats, each with its workers and workspaces. */
export function BotSidebarChats({
  bot,
  tree,
  workspaces,
  allWorkspaces,
  lineageChildrenByParentIdentity,
  activeLine,
  showUnassignedWorkspaces = true,
  steps,
  onStep,
  showOlder,
  onToggleOlder,
  onOpen
}: {
  bot: Bot
  tree: BotChatTree
  /** The bot's lines in Smart order, sleeping ones already left out. */
  workspaces: readonly Worktree[]
  /** Every line, sleeping ones too: attention under a hidden line still keeps its chat listed. */
  allWorkspaces: readonly Worktree[]
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  /** The open workspace's line, or the one it is nested under. */
  activeLine: Worktree | undefined
  showUnassignedWorkspaces?: boolean
  steps: Readonly<Record<string, number>>
  onStep: (chatId: string, steps: number) => void
  showOlder: boolean
  onToggleOlder: () => void
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { chats, workspaceChats, workspacesWithoutWorkers } = tree
  const [showHistory, setShowHistory] = useState(false)
  const regularChats = useMemo(
    () => chats.filter((chat) => chat.formerHomeAt === undefined),
    [chats]
  )
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const pinnedChatSet = useMemo(
    () => (pinnedBotChatIds.length > 0 ? new Set(pinnedBotChatIds) : undefined),
    [pinnedBotChatIds]
  )
  const front = useBotHomeFrontTab(bot.folderWorkspaceId)
  const inactive = useBotChatInactiveOptions(bot, front)
  // Only this bot's chats' folds, so a fold anywhere else re-renders nothing here.
  // Only the chats it lists, keyed once per chat list, not on every store write the selector runs for.
  const listed = useMemo(
    () => botSidebarListedChats(chats, pinnedChatSet, true, 'desktop', inactive),
    [chats, pinnedChatSet, inactive]
  )
  const foldKeys = useMemo(
    () => listed.map((chat) => botChatFoldKey(bot.hostId, bot.id, chat.chatId)),
    [listed, bot.hostId, bot.id]
  )
  const folds = useAppStore(useShallow((s) => foldKeys.map((key) => s.botChatFolds[key])))
  // Collapse all folds these too, until the list opens again.
  const collapseRevision = useAppStore((s) => s.botSidebarCollapseRevision)
  const [shownAtRevision] = useState(collapseRevision)
  const openHandoffs = shownAtRevision === collapseRevision
  const nesting = useBotWorkspaceNesting(lineageChildrenByParentIdentity, bot.hostId)
  const activeWorkspace = useActiveBotWorkspace()
  const holdsOpen = activeLine !== undefined
  const view = useMemo(() => {
    const foldById = new Map(listed.map((chat, index) => [chat.chatId, folds[index]]))
    return buildBotSidebarTree({
      chats,
      workspaces,
      workspaceChats,
      workspacesWithoutWorkers,
      nesting,
      foldOf: (chatId) => foldById.get(chatId),
      openHandoffs,
      stepsOf: (chatId) => steps[chatId] ?? 0,
      isOpenLine: (line) => holdsOpen && isActiveSidebarWorkspace(line, activeWorkspace),
      pinnedChatIds: pinnedBotChatIds,
      includeFormerHomes: true,
      inactive
    })
  }, [
    chats,
    listed,
    workspaceChats,
    workspacesWithoutWorkers,
    nesting,
    workspaces,
    folds,
    openHandoffs,
    steps,
    holdsOpen,
    activeWorkspace,
    pinnedBotChatIds,
    inactive
  ])
  const regularViews = useMemo(
    () => view.chats.filter(({ chat }) => chat.formerHomeAt === undefined),
    [view.chats]
  )
  const history = useMemo(
    () =>
      view.chats
        .filter(({ chat }) => chat.formerHomeAt !== undefined)
        .sort((a, b) => (b.chat.formerHomeAt ?? 0) - (a.chat.formerHomeAt ?? 0)),
    [view.chats]
  )
  // A reveal of a worker line under a folded chat opens that chat, once per request.
  const reveal = useBotsRevealRequest(botSidebarEntryKey(bot))
  const revealChatId =
    chats.find(
      (chat) =>
        chat.chatId === reveal?.target.chatId ||
        (chat.liveSessionId && chat.liveSessionId === reveal?.target.chatId)
    )?.chatId ?? reveal?.target.chatId
  const revealWorker = reveal?.target.hostDown ? undefined : reveal?.target.worker
  const revealLine = revealWorker ? view.rootOf(revealWorker.identity) : undefined
  const revealNonce = reveal?.nonce ?? null
  const setBotChatFold = useAppStore((s) => s.setBotChatFold)
  const handledRevealNonce = useRef<number | null>(null)
  const holder = revealLine
    ? view.chats.find((chatView) => chatView.foldable && chatView.lines.includes(revealLine))
    : undefined
  useEffect(() => {
    if (revealNonce !== null && holder && handledRevealNonce.current !== revealNonce) {
      handledRevealNonce.current = revealNonce
      if (holder.chat.formerHomeAt !== undefined) {
        setShowHistory(true)
      }
      if (!holder.open) {
        setBotChatFold(bot.hostId, bot.id, holder.chat.chatId, 'open')
      }
    }
  }, [revealNonce, holder, setBotChatFold, bot.hostId, bot.id])
  // A former Home draws only under Home's open history.
  const unreadHistoryNonce =
    reveal?.expandChat && history.some(({ chat }) => chat.chatId === revealChatId)
      ? reveal.nonce
      : null
  useEffect(() => {
    if (unreadHistoryNonce !== null) {
      setShowHistory(true)
    }
  }, [unreadHistoryNonce])
  const { held, ref: holdRef, handlers: holdHandlers } = useListHold()
  const liveLineIds = useMemo(() => botLiveWorkspaceIds(chats), [chats])
  const revealHeld = useMemo(
    () =>
      reveal && !reveal.target.hostDown
        ? {
            chatId: revealChatId,
            lineIds: revealWorker
              ? [revealWorker.id, ...revealWorker.ancestors.map((line) => line.id)]
              : []
          }
        : null,
    [reveal, revealChatId, revealWorker]
  )
  const { recent, older } = useBotSidebarOlderChats({
    bot,
    entryKey: botSidebarEntryKey(bot),
    views: regularViews,
    readChats: regularChats,
    workspaces: allWorkspaces,
    workspaceChats,
    lineageChildrenByParentIdentity,
    liveLineIds,
    activeLineId: holdsOpen ? activeWorkspace.worktreeId : null,
    reveal: revealHeld,
    front,
    pinnedChatIds: pinnedBotChatIds,
    fresh: tree.state === 'ready' && tree.landed && !tree.refreshFailed && !tree.changeUnread,
    expanded: showOlder,
    held
  })
  const { setOlderFocused, olderFocused, markToggleLeftWithFocus } = useOlderChatFocus(
    older,
    holdRef
  )
  const notes = useMemo(() => {
    const labels = new Map<string, string>()
    for (const [line, note] of view.notes) {
      labels.set(
        line,
        note === 'handed-over'
          ? t('bots.chats.handedOverInline', 'handed over')
          : t('bots.chats.fromClosedChatInline', 'from closed chat')
      )
    }
    return labels
  }, [view.notes, t])

  const chatRow = (chatView: BotSidebarChatView<Worktree>, folded: boolean): React.JSX.Element => (
    <BotSidebarChat
      key={chatView.chat.chatId}
      bot={bot}
      view={chatView}
      folded={folded}
      hiding={folded && !showOlder}
      onOlderFocus={setOlderFocused}
      notes={notes}
      lineageChildrenByParentIdentity={view.childrenByIdentity}
      onStep={onStep}
      onOpen={onOpen}
    />
  )
  const keepOlder = useSidebarFoldPresence(showOlder)
  // One keyed list, toggle included, so a chat moving between recent and older keeps its row (focus,
  // open menu) instead of mounting again under another parent.
  // The owner's own chats with the older ones folded after them, the bot's groups, then the
  // negotiations under their header, so neither the toggle nor a group reads as a negotiation.
  const { data, filter, ungroupedClosed, toggleUngrouped, expandUngrouped, setGroupCollapsed } =
    useSidebarTopics()
  const [localUngroupedClosed, setLocalUngroupedClosed] = useState(false)
  // The ordinary chats the sidebar lists, whatever the filter: one of an archived group brings it back.
  const archiveScope = useMemo(
    () => ({
      chats,
      listed: new Set(listed.flatMap((chat) => (isOrdinaryBotChat(chat) ? [chat.chatId] : [])))
    }),
    [chats, listed]
  )
  usePersistRevivedBotChatGroups(bot, data, archiveScope.listed, tree.state === 'ready')
  const visible = regularViews.filter(
    ({ chat }) => matchesFilter(chat, filter, pinnedBotChatIds) || chat.chatId === revealChatId
  )
  const rooms = tree.groups.length
    ? [<BotSidebarGroupRooms key={GROUPS_KEY} bot={bot} groups={tree.groups} onOpen={onOpen} />]
    : []
  const row = (v: BotSidebarChatView<Worktree>) => chatRow(v, false)
  const rows =
    data.viewMode === 'topic'
      ? topicRows(
          bot,
          visible,
          row,
          data,
          rooms,
          reveal?.scrollOnly ? undefined : revealChatId,
          ungroupedClosed ?? localUngroupedClosed,
          toggleUngrouped ?? (() => setLocalUngroupedClosed((closed) => !closed)),
          archiveScope,
          {
            setGroupCollapsed,
            expandUngrouped: expandUngrouped ?? (() => setLocalUngroupedClosed(false))
          }
        )
      : filter !== 'all'
        ? botSidebarRowsBySide(visible, row, rooms)
        : botSidebarRowsBySide(
            recent,
            (chatView) =>
              chatView.chat.origin === 'home' && history.length > 0 ? (
                <Fragment key={chatView.chat.chatId}>
                  {chatRow(chatView, false)}
                  <BotSidebarHomeHistory
                    activity={showHistory ? undefined : summarizeChatGroupActivity(history)}
                    open={showHistory}
                    onShowAll={() => openBotChats(bot)}
                    onToggle={() => setShowHistory((open) => !open)}
                  >
                    {showHistory ? history.map((archive) => chatRow(archive, false)) : null}
                  </BotSidebarHomeHistory>
                </Fragment>
              ) : (
                chatRow(chatView, false)
              ),
            [
              ...(older.length > 0
                ? [
                    <BotSidebarOlderToggle
                      key={OLDER_TOGGLE_KEY}
                      earlierChats
                      count={older.length}
                      open={showOlder}
                      onToggle={onToggleOlder}
                      onRemovedWithFocus={markToggleLeftWithFocus}
                      olderFocused={olderFocused}
                    />
                  ]
                : []),
              ...(older.length > 0 && keepOlder
                ? older.map((chatView) => chatRow(chatView, true))
                : []),
              ...rooms
            ]
          )
  const [virtualized, setVirtualized] = useState(rows.length > 40)
  if (!virtualized && rows.length > 40) {
    setVirtualized(true)
  }

  return (
    // `contents`, so the rows stay the parent's flex children; it only watches the pointer and focus.
    <div ref={holdRef} className="contents" {...holdHandlers}>
      {virtualized || rows.length > 40 ? (
        <VirtualBotChatRows
          rows={rows}
          activeId={front?.entityId}
          revealId={
            history.some(({ chat }) => chat.chatId === revealChatId)
              ? recent.find(({ chat }) => chat.origin === 'home')?.chat.chatId
              : revealChatId
          }
        />
      ) : (
        rows
      )}
      {showUnassignedWorkspaces && view.stray.length > 0 ? (
        <AttachedWorktreeCards
          roots={view.stray}
          lineageChildrenByParentIdentity={view.childrenByIdentity}
          compactLine
          lineOwnerHostId={bot.hostId}
          lineNotes={notes}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  )
}
