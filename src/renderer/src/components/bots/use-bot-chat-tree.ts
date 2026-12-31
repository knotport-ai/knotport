import { useDecisionWrites } from './items/decision-writes'
import { projectDecisionTask } from '../../../../shared/bots/bot-decision-state'
import { botChatCacheGuard } from './bot-chat-cache-guard'
import { botChatViewer } from './bot-chat-viewer'
import { useBotReplyReceipts } from './use-bot-reply-receipts'
import { useBotHostReadCatchup } from './use-bot-host-read-catchup'
import {
  botChatUnreadFields,
  replyPane,
  botReplyReceiptKey,
  type BotReplyReceipts
} from '../../../../shared/bots/bot-unread-replies'
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BOT_CHAT_TREE_KINDS } from '../../../../shared/bots/bot-change-scope'
import { useShallow } from 'zustand/react/shallow'
import { readWebChatMark } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { useAppStore } from '@/store'
import { botRefKey, callBotRpc, type BotRef } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  botOwnChatTree,
  orderBotChats,
  type BotChatTreeChat,
  type BotChatTreeRead,
  type BotChatTreeWorker
} from '../../../../shared/bots/bot-chat-tree'
import { botChatTreeCursor, mergeShownFinished } from '../../../../shared/bots/bot-chat-tree-model'
import type { BotChatTreeGroup } from '../../../../shared/bots/bot-chat-activity'
import { createBotHostRead, useBotHostRead, type BotHostReadState } from './use-bot-host-read'
import { useBotHostReadState } from './use-bot-host-read-state'
import { useHandoffPeerRereads } from './use-handoff-peer-rereads'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { sharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { withViewerChatTabs } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { useBotMarkedChats } from './use-bot-marked-chats'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

/** Work changes come in bursts, so reads start at most this often. */
const CHAT_TREE_MIN_READ_GAP_MS = 1000

// One read per bot for the panel and the sidebar alike; kept, so unfolding a bot again shows its chats at once.
export const chatTreeRead = createBotHostRead<BotChatTreeRead>(
  'bots.chatTree',
  (result: BotChatTreeRead) => result,
  'Failed to read bot chats:',
  BOT_CHAT_TREE_KINDS,
  CHAT_TREE_MIN_READ_GAP_MS,
  botChatCacheGuard
)

export type BotChatTree = Pick<BotChatTreeRead, 'tabsUnavailable' | 'workspacesWithoutWorkers'> & {
  receipts?: BotReplyReceipts
  /** Home first, then waiting on you, replying, newest; closed last. */
  chats: BotChatTreeChat[]
  /** Each of the bot's workspaces by the chat it sits under. */
  workspaceChats: Record<string, string>
  /** The groups the bot is in, newest first; none from an older host or for a teammate. */
  groups: readonly BotChatTreeGroup[]
  /** Reads the chat's next 8 finished workers onto its list. */
  loadMore: (chatId: string) => void
  /** Whether the chats have been read. */
  state: BotHostReadState
  /** The chats are the last good read after a refresh failed. */
  refreshFailed: boolean
  /** A read landed since this surface opened: the chats aren't only the kept ones. */
  landed: boolean
  /** The host said the bot's work changed and no read started since has landed: the chats may be out of date. */
  changeUnread: boolean
  retry: () => void
}

/** Finished workers shown past the host's newest, by chat; kept per surface, so each steps on its own. */
type LoadedPages = { botKey: string; byChat: Record<string, BotChatTreeWorker[]> }

const NO_WORKSPACES: Record<string, string> = {}
const NO_GROUPS: readonly BotChatTreeGroup[] = []
const NO_PAGES: LoadedPages['byChat'] = {}

type ChangeNotices = {
  unread: boolean
  /** Bumped by each notice, so only the newest notice's read clears `unread`. */
  latest: number
  /** A settle is waiting on a read. */
  settling: boolean
  listeners: Set<() => void>
  /** Asks again for a read covering the newest notice: when a reader attaches while one is unread. */
  settle: () => void
  stop: () => void
}

/** Per bot, shared by every surface reading its chats (sidebar, Chats panel), for as long as any does:
 *  set by each change notice, cleared only when a read that started after the newest notice lands. */
const changeNoticesByBot = new Map<string, ChangeNotices>()

function watchChangeNotices(bot: BotRef, key: string): ChangeNotices {
  const notices: ChangeNotices = {
    unread: false,
    latest: 0,
    settling: false,
    listeners: new Set(),
    settle: () => {},
    stop: () => {}
  }
  const tell = (): void => notices.listeners.forEach((listener) => listener())
  // Unchanged answers notify no reader, so this waits on the read itself, not on the shown value. A read
  // that fails or never comes leaves `unread` set until a later covering read lands: the next notice's,
  // the window showing again, or a reader attaching (its own first read, shared, not an extra one).
  const settle = (): void => {
    const notice = notices.latest
    notices.settling = true
    void chatTreeRead.requestSettled(bot).then((settled) => {
      if (changeNoticesByBot.get(key) !== notices) {
        return
      }
      notices.settling = false
      if (settled.ok && notice === notices.latest) {
        notices.unread = false
        tell()
      }
    })
  }
  notices.settle = settle
  const onChanged = (): void => {
    notices.latest += 1
    if (!notices.unread) {
      notices.unread = true
      tell()
    }
    // The same coalesced refresh also drives the Dock and menu bar in the background.
    settle()
  }
  const onVisible = (): void => {
    if (notices.unread && !notices.settling && document.visibilityState === 'visible') {
      settle()
    }
  }
  const stopListening = onBotsChanged(onChanged, bot.hostId, {
    botId: bot.id,
    kinds: chatTreeRead.kinds
  })
  document.addEventListener('visibilitychange', onVisible)
  notices.stop = () => {
    stopListening()
    document.removeEventListener('visibilitychange', onVisible)
  }
  return notices
}

/** Whether the host said the bot's work changed and no read started since has landed. */
function useChangeUnread(bot: Bot | null): boolean {
  const hostId = bot?.hostId ?? null
  const botId = bot?.id ?? null
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!hostId || !botId) {
        return () => {}
      }
      const ref = { hostId, id: botId }
      const key = botRefKey(ref)
      let notices = changeNoticesByBot.get(key)
      if (!notices) {
        notices = watchChangeNotices(ref, key)
        changeNoticesByBot.set(key, notices)
      }
      const watched = notices
      watched.listeners.add(listener)
      // A reader attaching starts its own read; an unread notice with no settle waiting rides on it.
      if (watched.unread && !watched.settling) {
        watched.settle()
      }
      return () => {
        watched.listeners.delete(listener)
        if (watched.listeners.size === 0 && changeNoticesByBot.get(key) === watched) {
          watched.stop()
          changeNoticesByBot.delete(key)
        }
      }
    },
    [hostId, botId]
  )
  const getUnread = useCallback(
    () =>
      hostId && botId
        ? (changeNoticesByBot.get(botRefKey({ hostId, id: botId }))?.unread ?? false)
        : false,
    [hostId, botId]
  )
  return useSyncExternalStore(subscribe, getUnread, getUnread)
}

/** The bot's chats with their workers, from its host (a paired server's too); empty until read.
 *  Pass null to read nothing, for a surface that shows no chats (a folded bot, say). */
const NO_TABS: string[] = []

export function useBotChatTree(bot: Bot | null): BotChatTree {
  const read = useBotHostRead(chatTreeRead, bot, undefined, undefined, true, true)
  const { state, refreshFailed, landed, retry } = useBotHostReadState(chatTreeRead, bot)
  const changeUnread = useChangeUnread(bot)
  useHandoffPeerRereads(chatTreeRead, bot, read?.chats)
  const receipts = useBotReplyReceipts(bot, read?.chats)
  useBotHostReadCatchup(bot, read?.chats, receipts)
  const hostId = bot?.hostId ?? null
  const manualUnread = useAppStore(
    useShallow((state) =>
      (read?.chats ?? []).map(
        (chat) =>
          readWebChatMark(
            state,
            'manuallyUnreadTurnsByPaneKey',
            chatPaneKey(chat.liveSessionId ?? chat.chatId)
          ) !== undefined
      )
    )
  )
  // A shared agent's host lists its owner's tabs; this window's own say which of this account's
  // chats have one.
  const sharedHome =
    bot && sharedBotHostOf(bot.hostId) ? folderWorkspaceKey(bot.folderWorkspaceId) : null
  const localTabs = useAppStore(
    useShallow((s) =>
      sharedHome
        ? (s.unifiedTabsByWorktree[sharedHome] ?? []).flatMap((tab) =>
            tab.contentType === 'agent-session' && tab.entityId ? [tab.entityId] : []
          )
        : NO_TABS
    )
  )
  const viewer = useAppStore(botChatViewer)
  const botKey = bot ? JSON.stringify([viewer, botRefKey(bot)]) : ''
  const [pages, setPages] = useState<LoadedPages>({ botKey, byChat: {} })
  const byChat = pages.botKey === botKey ? pages.byChat : NO_PAGES

  const writes = useDecisionWrites(bot)
  const chats = useMemo(() => {
    const entries = sharedHome
      ? withViewerChatTabs(read?.chats ?? [], new Set(localTabs))
      : (read?.chats ?? [])
    const runningKeys = Object.keys(byChat).length
      ? new Set(entries.flatMap((chat) => chat.running.map((worker) => worker.key)))
      : undefined
    return orderBotChats(
      entries.map((chat, index) => {
        const loaded = byChat[chat.chatId]
        const receipt = hostId ? receipts[botReplyReceiptKey(hostId, replyPane(chat))] : undefined
        const unseen = chat.unseen && receipt === undefined
        const manuallyUnread = manualUnread[index] || undefined
        const { unreadReplies, quietActivity } = botChatUnreadFields(
          { ...chat, unseen, manuallyUnread },
          receipt
        )
        const unread = unreadReplies > 0
        // An unchanged chat keeps the read's object, so rows memoized on it skip the render.
        const tasks = writes.length
          ? chat.tasks?.map((task) => projectDecisionTask(task, writes))
          : chat.tasks
        if (
          !loaded &&
          unread === chat.unread &&
          unseen === chat.unseen &&
          !manuallyUnread &&
          unreadReplies === (chat.unreadReplies ?? 0) &&
          quietActivity === (chat.quietActivity ?? false) &&
          tasks === chat.tasks
        ) {
          return chat
        }
        return {
          ...chat,
          tasks,
          unseen,
          manuallyUnread,
          unread,
          unreadReplies,
          quietActivity,
          ...(loaded
            ? {
                finished: mergeShownFinished(chat.finished, loaded, runningKeys)
              }
            : {})
        }
      })
    )
  }, [read, byChat, hostId, receipts, manualUnread, sharedHome, localTabs, writes])
  const loading = useRef(new Set<string>())

  const botId = bot?.id ?? null
  const loadMore = useCallback(
    (chatId: string) => {
      if (!hostId || !botId || loading.current.has(chatId)) {
        return
      }
      const shown = chats.find((chat) => chat.chatId === chatId)?.finished ?? []
      const last = shown.at(-1)
      loading.current.add(chatId)
      void callBotRpc<BotChatTreeRead>({ hostId }, 'bots.chatTree', {
        botId,
        chatId,
        ...(last ? { finishedAfter: botChatTreeCursor(last) } : {})
      })
        .then(({ chats: [page] }) => {
          if (!page || botChatViewer(useAppStore.getState()) !== viewer) {
            return
          }
          setPages((current) => {
            const base = current.botKey === botKey ? current.byChat : {}
            // What was on screen stays, so a worker finishing between pages never drops one.
            return { botKey, byChat: { ...base, [chatId]: [...shown, ...page.finished] } }
          })
        })
        .catch((error: unknown) => console.error('Failed to read more of a bot chat:', error))
        .finally(() => loading.current.delete(chatId))
    },
    [hostId, botId, botKey, chats, viewer]
  )

  return {
    receipts,
    tabsUnavailable: read?.tabsUnavailable,
    chats,
    workspaceChats: read?.workspaceChats ?? NO_WORKSPACES,
    workspacesWithoutWorkers: read?.workspacesWithoutWorkers,
    groups: read?.groups ?? NO_GROUPS,
    loadMore,
    state,
    refreshFailed,
    landed,
    changeUnread,
    retry
  }
}

/** The bot's chats as its own lists show them (Chats tab, sidebar, chat picker), group room sessions'
 *  workers under Home Chat (`botOwnChatTree`), each archived one marked (`archivedAt`) for History and
 *  each with the number its row and every total count (`withBotChatUnreadMarks`).
 *  What needs the owner reads `useBotChatTree`. */
export function useBotOwnChatTree(bot: Bot | null): BotChatTree {
  const tree = useBotChatTree(bot)
  const own = useMemo(
    () => botOwnChatTree({ chats: tree.chats, workspaceChats: tree.workspaceChats }),
    [tree.chats, tree.workspaceChats]
  )
  const chats = useBotMarkedChats(bot, own.chats)
  return own.chats === tree.chats && chats === tree.chats
    ? tree
    : { ...tree, workspaceChats: own.workspaceChats, chats }
}
