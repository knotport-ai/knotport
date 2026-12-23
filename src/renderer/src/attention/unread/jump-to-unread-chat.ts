import { isBotChatInFront, openBotSidebarChat } from '@/components/bots/open-bot-row-from-sidebar'
import { openBotSession } from '@/components/bots/bot-session-open'
import { unfoldBotsSidebarPath } from '@/components/bots/reveal-bot-sidebar-row'
import { useUnreadBotChatReveal } from '@/components/bots/unread-bot-chat-reveal'
import { TOGGLE_WORKSPACE_BOARD_EVENT } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { isWorkspaceBoardOpen } from '@/components/sidebar/workspace-board/surface/workspace-board-open-state'
import { useAppStore } from '@/store'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import {
  GROUPS_GROUP_KEY,
  PEOPLE_GROUP_KEY
} from '../../../../shared/sidebar-list/sections/group-keys'
import type { SidebarBotsRevealTarget } from '../../../../shared/sidebar-list/sidebar-reveal-target'
import { selectUnreadTargets, useMessageCounts, type UnreadChatTarget } from './message-counts'
import { cancelConversationRowReveal, revealConversationRow } from './reveal-conversation-row'

// Opened by this run of presses: a chat can stay unread (its window unfocused, its read still landing), and
// the next press must move on from it.
const visited = new Set<string>()

function isInFront(target: UnreadChatTarget): boolean {
  const state = useAppStore.getState()
  if (target.kind === 'person') {
    return (
      state.activeView === 'contact-chat' &&
      state.activeContactChat?.accountId === target.accountId &&
      state.activeContactChat.personId === target.personId
    )
  }
  if (target.kind === 'group') {
    return (
      state.activeView === 'group-chat' &&
      state.activeGroupChat?.accountId === target.accountId &&
      state.activeGroupChat.conversationId === target.conversationId
    )
  }
  return isBotChatInFront(target.bot, target.chat)
}

function nextUnreadTarget(): UnreadChatTarget | undefined {
  const targets = selectUnreadTargets(useMessageCounts.getState())
  const unread = new Set(targets.map(({ key }) => key))
  for (const key of visited) {
    if (!unread.has(key)) {
      visited.delete(key)
    }
  }
  const elsewhere = targets.filter((target) => !isInFront(target))
  const fresh = elsewhere.find(({ key }) => !visited.has(key))
  if (fresh) {
    return fresh
  }
  visited.clear()
  return elsewhere[0] ?? targets[0]
}

/** The list the target's row is in must be on screen before the row can be. */
function showChatList(): void {
  const state = useAppStore.getState()
  state.setSidebarBody('workspaces')
  if (!state.sidebarOpen) {
    state.setSidebarOpen(true)
  }
  // The board covers the chat, so opening one from the sidebar closes it too.
  if (isWorkspaceBoardOpen()) {
    window.dispatchEvent(new CustomEvent(TOGGLE_WORKSPACE_BOARD_EVENT))
  }
}

function unfoldSection(key: string): void {
  const state = useAppStore.getState()
  if (state.collapsedGroups.has(key)) {
    state.toggleCollapsedGroup(key)
  }
}

/**
 * Opens the next unread conversation the Chats badge counts and shows its row in the sidebar, going round
 * them all before repeating one. False when nothing is unread.
 */
export function jumpToNextUnreadChat(): boolean {
  const target = nextUnreadTarget()
  if (!target) {
    return false
  }
  visited.add(target.key)
  cancelConversationRowReveal()
  useUnreadBotChatReveal.setState({ target: null })
  showChatList()
  if (target.kind === 'person') {
    const { accountId, personId } = target
    unfoldSection(PEOPLE_GROUP_KEY)
    useAppStore.getState().openContactChat({ accountId, personId })
    revealConversationRow(PEOPLE_GROUP_KEY, 'data-person-row', personId)
    return true
  }
  if (target.kind === 'group') {
    const { accountId, conversationId } = target
    unfoldSection(GROUPS_GROUP_KEY)
    useAppStore.getState().openGroupChat({ accountId, conversationId })
    revealConversationRow(GROUPS_GROUP_KEY, 'data-unified-group-row', conversationId)
    return true
  }
  const { bot, chat, entryKey } = target
  const row: SidebarBotsRevealTarget = {
    section: 'bots',
    entryKey,
    // A single-session bot is its row alone.
    ...(isBotSingleSession(bot) ? {} : { chatId: chat.chatId }),
    hostDown: false
  }
  unfoldBotsSidebarPath('bot', row, bot.folderWorkspaceId)
  const front = isInFront(target) && !chat.run ? selectFrontTab(useAppStore.getState()) : null
  if (front) {
    // Already open but scrolled away from the reply: its newest output is what is unread.
    openBotSession(bot, front.entityId)
  } else {
    openBotSidebarChat(bot, chat, () => {})
  }
  useUnreadBotChatReveal.setState({ target: row })
  return true
}

export function resetUnreadChatJumpForTests(): void {
  visited.clear()
}
