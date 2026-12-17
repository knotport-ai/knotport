import React, {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botChatFoldKey } from '../../../../shared/bots/bot-chat-tree'
import {
  botLiveWorkspaceIds,
  botSidebarListedChats
} from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  buildBotSidebarTree,
  type BotSidebarChatView
} from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotSidebarChat } from './BotSidebarChatRow'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { BotSidebarGroupRooms } from './BotSidebarGroupRooms'
import type { BotChatTree } from './use-bot-chat-tree'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { useBotsRevealRequest } from './bots-sidebar-reveal-context'
import { BotSidebarOlderToggle } from './BotSidebarOlderChats'
import { BotSidebarHomeHistory } from './BotSidebarHomeHistory'
import { VirtualBotChatRows } from './VirtualBotChatRows'
import {
  useBotHomeFrontTab,
  useBotSidebarOlderChats,
  useListHold
} from './use-bot-sidebar-older-chats'

/** Not a chat id: chat ids are session ids. */
const OLDER_TOGGLE_KEY = '\u0000older-toggle'
const GROUPS_KEY = '\u0000groups'

/** The bot's open chat tabs in the panel's order, each with the workspaces its workers have, nested by
 *  indent; settled ones a day old fold under one "Show N older" link. */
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
  activeLine: Worktree | undefined
  showUnassignedWorkspaces?: boolean
  steps: Readonly<Record<string, number>>
  onStep: (chatId: string, steps: number) => void
  showOlder: boolean
  onToggleOlder: () => void
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { chats, workspaceChats } = tree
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
  // Only this bot's chats' folds, so a fold anywhere else re-renders nothing here.
  // Only the chats it lists, keyed once per chat list, not on every store write the selector runs for.
  const listed = useMemo(
    () => botSidebarListedChats(chats, pinnedChatSet, true),
    [chats, pinnedChatSet]
  )
  const foldKeys = useMemo(
    () => listed.map((chat) => botChatFoldKey(bot.hostId, bot.id, chat.chatId)),
    [listed, bot.hostId, bot.id]
  )
  const folds = useAppStore(useShallow((s) => foldKeys.map((key) => s.botChatFolds[key])))
  const view = useMemo(() => {
    const foldById = new Map(listed.map((chat, index) => [chat.chatId, folds[index]]))
    return buildBotSidebarTree({
      chats,
      workspaces,
      workspaceChats,
      foldOf: (chatId) => foldById.get(chatId),
      stepsOf: (chatId) => steps[chatId] ?? 0,
      activeLineId: activeLine?.id ?? null,
      pinnedChatIds: pinnedBotChatIds,
      includeFormerHomes: true
    })
  }, [chats, listed, workspaceChats, workspaces, folds, steps, activeLine, pinnedBotChatIds])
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
  const revealWorker = reveal?.target.hostDown ? undefined : reveal?.target.worker
  const revealLineId = revealWorker ? (revealWorker.ancestors[0]?.id ?? revealWorker.id) : null
  const revealNonce = reveal?.nonce ?? null
  const setBotChatFold = useAppStore((s) => s.setBotChatFold)
  const handledRevealNonce = useRef<number | null>(null)
  const holder = revealLineId
    ? view.chats.find(
        (chatView) => chatView.foldable && chatView.lines.some((line) => line.id === revealLineId)
      )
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
  const { held, ref: holdRef, handlers: holdHandlers } = useListHold()
  const front = useBotHomeFrontTab(bot.folderWorkspaceId)
  // The older chat whose row (or portaled menu, through React's tree) holds focus, so Hide can take
  // focus first; checked against the chats listed as older now, so a row that lifted out never counts.
  const focusedOlderChat = useRef<string | null>(null)
  const olderChatIds = useRef<ReadonlySet<string>>(new Set())
  const setOlderFocused = useCallback((chatId: string | null) => {
    focusedOlderChat.current = chatId
  }, [])
  const liveLineIds = useMemo(() => botLiveWorkspaceIds(chats), [chats])
  const revealHeld = useMemo(
    () =>
      reveal && !reveal.target.hostDown
        ? {
            chatId: reveal.target.chatId,
            lineIds: revealWorker
              ? [revealWorker.id, ...revealWorker.ancestors.map((line) => line.id)]
              : []
          }
        : null,
    [reveal, revealWorker]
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
    activeLineId: activeLine?.id ?? null,
    reveal: revealHeld,
    front,
    pinnedChatIds: pinnedBotChatIds,
    fresh: tree.state === 'ready' && tree.landed && !tree.refreshFailed && !tree.changeUnread,
    held
  })
  useLayoutEffect(() => {
    const ids = new Set(older.map((chatView) => chatView.chat.chatId))
    // A chat that leaves the older list no longer counts as a focused older row, even if it folds again.
    if (focusedOlderChat.current !== null && !ids.has(focusedOlderChat.current)) {
      focusedOlderChat.current = null
    }
    olderChatIds.current = ids
  }, [older])
  // Focus is in one of this list's older rows: its own DOM, or a portal its row opened while it is still
  // listed as older. Another bot's list, an outside input or a lifted row never counts.
  const olderFocused = useCallback((): boolean => {
    const active = document.activeElement
    if (!active || active === document.body) {
      return false
    }
    const owned = [
      ...(holdRef.current?.querySelectorAll('[data-bot-sidebar-older-chat]') ?? [])
    ].some((row) => row.contains(active))
    const chatId = focusedOlderChat.current
    return owned || (chatId !== null && olderChatIds.current.has(chatId))
  }, [holdRef])
  // The toggle unmounting while it had focus (fewer than two left to fold) hands focus to the last chat
  // row; focus anywhere else is left alone.
  const toggleLeftWithFocus = useRef(false)
  const markToggleLeftWithFocus = useCallback(() => {
    toggleLeftWithFocus.current = true
  }, [])
  useLayoutEffect(() => {
    if (!toggleLeftWithFocus.current) {
      return
    }
    toggleLeftWithFocus.current = false
    if (document.activeElement === null || document.activeElement === document.body) {
      const rows = [
        ...(holdRef.current?.querySelectorAll<HTMLElement>('[data-bot-sidebar-chat]') ?? [])
      ]
      rows.at(-1)?.focus()
    }
  }, [older.length, holdRef])
  const notes = useMemo(() => {
    const labels = new Map<string, string>()
    for (const [worktreeId, note] of view.notes) {
      labels.set(
        worktreeId,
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
      lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
      onStep={onStep}
      onOpen={onOpen}
    />
  )
  const keepOlder = useSidebarFoldPresence(showOlder)
  // One keyed list, toggle included, so a chat moving between recent and older keeps its row (focus,
  // open menu) instead of mounting again under another parent.
  // The owner's own chats with the older ones folded after them, the bot's groups, then the
  // negotiations under their header, so neither the toggle nor a group reads as a negotiation.
  const rows = botSidebarRowsBySide(
    recent,
    (chatView) =>
      chatView.chat.origin === 'home' && history.length > 0 ? (
        <Fragment key={chatView.chat.chatId}>
          {chatRow(chatView, false)}
          <BotSidebarHomeHistory
            open={showHistory}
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
              count={older.length}
              open={showOlder}
              onToggle={onToggleOlder}
              onRemovedWithFocus={markToggleLeftWithFocus}
              olderFocused={olderFocused}
            />
          ]
        : []),
      ...(older.length > 0 && keepOlder ? older.map((chatView) => chatRow(chatView, true)) : []),
      ...(tree.groups.length > 0
        ? [<BotSidebarGroupRooms key={GROUPS_KEY} bot={bot} groups={tree.groups} onOpen={onOpen} />]
        : [])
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
            history.some(({ chat }) => chat.chatId === reveal?.target.chatId)
              ? recent.find(({ chat }) => chat.origin === 'home')?.chat.chatId
              : reveal?.target.chatId
          }
        />
      ) : (
        rows
      )}
      {showUnassignedWorkspaces && view.stray.length > 0 ? (
        <AttachedWorktreeCards
          roots={view.stray}
          lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
          compactLine
          lineOwnerHostId={bot.hostId}
          lineNotes={notes}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  )
}
