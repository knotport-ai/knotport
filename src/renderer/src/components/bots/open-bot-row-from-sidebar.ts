import { openBotHomeTab } from '@/lib/bot-catalog'
import { botRefKey, botTarget } from '@/lib/bot-hosts'
import { readBotOwnChats } from '@/lib/bot-own-work'
import { endTeammateView } from '@/runtime/teammate-view/teammate-view-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { selectLiveAgentStatusEntriesForWorktree } from '@/components/sidebar/workspace-card/activity/worktree-agent-row-selectors'
import type { Bot } from '../../../../shared/bot-types'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { BotOthersWorkScope } from '../../../../shared/bots/bot-others-work'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { isInternalBotSessionId } from '../../../../shared/bots/bot-internal-session'
import {
  botOwnChatTree,
  chatRunningCount,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { readBotChatArchives, withBotChatArchives } from '../../../../shared/bots/bot-chat-archive'
import type { ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { openBotSession, openWorkspaceChatRow } from './bot-session-open'
import { openBotFromSidebar, beginBotSidebarOpen } from './open-bot-from-sidebar'
import { chatTreeRead } from './use-bot-chat-tree'

export function matchesBotChatSession(chat: BotChatTreeChat, sessionId: string): boolean {
  return chat.chatId === sessionId || chat.liveSessionId === sessionId
}

function chatFromSession(
  chatId: string,
  origin: BotChatTreeChat['origin'],
  title = ''
): BotChatTreeChat {
  return {
    chatId,
    title,
    origin,
    live: 'idle',
    unread: false,
    closed: false,
    lastActiveAt: 0,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}

function readSidebarChatCandidates({
  bot,
  home,
  chats,
  topics,
  others
}: Pick<BotRowOpen, 'bot' | 'home' | 'chats' | 'topics' | 'others'>): BotChatTreeChat[] {
  const store = useAppStore.getState()
  const snapshot = chatTreeRead.snapshot(botRefKey(bot))
  const cached = snapshot ? botOwnChatTree(snapshot).chats : []
  const candidates = new Map(
    (chats.length ? chats : cached)
      .filter(
        (chat) =>
          !isInternalBotSessionId(chat.chatId) &&
          !(chat.liveSessionId && isInternalBotSessionId(chat.liveSessionId))
      )
      .map((chat) => [chat.chatId, chat])
  )
  const known = new Set(
    [...candidates.values()].flatMap((chat) =>
      chat.liveSessionId ? [chat.chatId, chat.liveSessionId] : [chat.chatId]
    )
  )
  const add = (id: string, origin: BotChatTreeChat['origin'], title?: string): void => {
    if (!known.has(id) && !isBotGroupMemberSession(id) && !isInternalBotSessionId(id)) {
      known.add(id)
      candidates.set(id, chatFromSession(id, origin, title))
    }
  }
  if (bot.chatSessionId && ![...candidates.values()].some((chat) => chat.origin === 'home')) {
    add(bot.chatSessionId, 'home')
  }
  for (const link of home.externalConversations ?? []) {
    add(link.sessionId, link.source === 'discord' ? 'side' : link.source, link.title)
  }
  for (const chat of readBotOwnChats(bot) ?? []) {
    const id = chatPaneKeySessionId(chat.paneKey)
    if (id) {
      add(id, 'side', chat.title)
    }
  }
  // A just-started chat may have a status row before either host list includes it.
  for (const entry of selectLiveAgentStatusEntriesForWorktree(store, folderWorkspaceKey(home.id))) {
    const id = chatPaneKeySessionId(entry.paneKey)
    if (id && entry.state === 'working' && !others.hasPane(entry.paneKey)) {
      add(id, 'side')
    }
  }
  const all = [...candidates.values()]
  const archives = topics ? readBotChatArchives(topics) : null
  return archives ? withBotChatArchives(all, archives, new Set(store.pinnedBotChatIds)) : all
}

type BotRowOpen = {
  bot: Bot
  home: FolderWorkspace
  chats: readonly BotChatTreeChat[]
  topics: ChatTopics | null
  others: BotOthersWorkScope
  onOpened: () => void
  revealChat: (chat: BotChatTreeChat) => void
}

function readRunningBotSidebarChats(options: BotRowOpen): BotChatTreeChat[] {
  const { bot, others } = options
  const { agentStatusByPaneKey } = useAppStore.getState()
  const sessionStatus = getStructuredAgentSessionStatusFeed(botTarget(bot)).getSnapshot()
  const candidates = readSidebarChatCandidates(options)
  const successors = new Set(
    candidates.flatMap((chat) =>
      chat.liveSessionId && chat.liveSessionId !== chat.chatId ? [chat.liveSessionId] : []
    )
  )
  // A mixed-version read can contain both rows for a single /clear lineage.
  const running = candidates.flatMap((chat) => {
    if (
      successors.has(chat.chatId) ||
      chat.closed ||
      chat.archivedAt !== undefined ||
      chat.formerHomeAt !== undefined
    ) {
      return []
    }
    const keys = [chat.chatId, chat.liveSessionId].flatMap((id) => (id ? [chatPaneKey(id)] : []))
    if (chat.run?.paneKey) {
      keys.push(chat.run.paneKey)
    }
    const ownKeys = keys.filter((key) => !others.hasPane(key))
    if (ownKeys.length === 0) {
      return []
    }
    const entries = ownKeys.flatMap((key) => {
      const entry = agentStatusByPaneKey.get(key)
      return entry ? [entry] : []
    })
    const starting = ownKeys.some((key) => {
      const id = chatPaneKeySessionId(key)
      return id !== null && sessionStatus.get(id)?.hostExecutionPhase === 'starting'
    })
    const direct =
      starting ||
      entries.some((entry) => entry.state === 'working') ||
      (chat.live === 'replying' && !entries.some((entry) => entry.updatedAt >= chat.lastActiveAt))
    return direct || chatRunningCount(chat) > 0
      ? [
          {
            chat,
            direct,
            lastActiveAt: Math.max(chat.lastActiveAt, ...entries.map((entry) => entry.updatedAt))
          }
        ]
      : []
  })
  return running
    .sort(
      (a, b) =>
        Number(b.chat.origin === 'home') - Number(a.chat.origin === 'home') ||
        Number(b.direct) - Number(a.direct) ||
        b.lastActiveAt - a.lastActiveAt ||
        a.chat.chatId.localeCompare(b.chat.chatId)
    )
    .map(({ chat }) => chat)
}

export function isBotChatInFront(bot: Bot, chat: BotChatTreeChat): boolean {
  const state = useAppStore.getState()
  const active = state.activeWorkspaceKey ?? state.activeWorktreeId
  if (state.activeView !== 'terminal' || !active) {
    return false
  }
  const tab = selectFrontTab(state)
  if (!tab || (tab.executionHostId && tab.executionHostId !== bot.hostId)) {
    return false
  }
  if (chat.run) {
    const pane = chat.run.paneKey ? parsePaneKey(chat.run.paneKey) : null
    return (
      tab.contentType === 'terminal' &&
      tab.entityId === pane?.tabId &&
      physicalWorkspaceOf(active) === chat.run.worktreeId
    )
  }
  return (
    physicalWorkspaceOf(active) === folderWorkspaceKey(bot.folderWorkspaceId) &&
    tab.contentType === 'agent-session' &&
    matchesBotChatSession(chat, tab.entityId)
  )
}

export function openBotRowFromSidebar(options: BotRowOpen): void {
  const { bot, chats, onOpened, revealChat } = options
  const running = readRunningBotSidebarChats(options)
  if (!running.length) {
    openBotFromSidebar(bot, onOpened)
    return
  }
  const home =
    running.find((chat) => chat.origin === 'home') ??
    chats.find((chat) => chat.origin === 'home' && !chat.closed) ??
    chatTreeRead
      .snapshot(botRefKey(bot))
      ?.chats.find((chat) => chat.origin === 'home' && !chat.closed) ??
    chatFromSession(bot.chatSessionId ?? '', 'home')
  const cycle =
    running.length === 1 ? running : [home, ...running.filter((chat) => chat.origin !== 'home')]
  const index = cycle.length === 1 ? -1 : cycle.findIndex((chat) => isBotChatInFront(bot, chat))
  const target = cycle[(index + 1) % cycle.length]!
  openBotSidebarChat(bot, target, onOpened, revealChat)
}

/** Opens one of the bot's listed chats, as its own row does; the one in front goes to its newest output. */
export function openBotSidebarChat(
  bot: Bot,
  target: BotChatTreeChat,
  onOpened: () => void,
  revealChat?: (chat: BotChatTreeChat) => void
): void {
  const current = beginBotSidebarOpen()
  endTeammateView(folderWorkspaceKey(bot.folderWorkspaceId), 'agent-row')
  revealChat?.(target)
  if (target.origin === 'home' && target.formerHomeAt === undefined) {
    void openBotHomeTab(bot, { current }).then((opened) => {
      if (opened && current()) {
        onOpened()
      }
    })
    return
  }
  if (target.run || target.formerHomeAt !== undefined) {
    openWorkspaceChatRow(bot, target)
  } else {
    const shown = selectFrontTab(useAppStore.getState())
    const sessionId =
      isBotChatInFront(bot, target) && shown?.entityId === target.liveSessionId
        ? target.liveSessionId
        : target.chatId
    openBotSession(bot, sessionId ?? target.chatId)
  }
  onOpened()
}
