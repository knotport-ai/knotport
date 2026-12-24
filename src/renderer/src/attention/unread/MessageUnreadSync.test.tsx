// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MessageUnreadSync } from './MessageUnreadSync'
import {
  resetMessageCountsForTests,
  selectUnreadMessageTotal,
  selectUnreadTargets,
  sumUnreadTargets,
  useMessageCounts
} from './message-counts'
import { useAppStore } from '@/store'
import type * as entryKeys from '@/components/bots/bot-sidebar-entry-keys'
import type * as botHostViews from '@/lib/bot-host-views'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { chat } from '@/components/bots/bot-sidebar-entry-fixture'
import { DISABLED_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { isWorktreeNotificationDeliveryMuted } from '../worktree-notification-mute'
import { UnreadMessagePill } from './UnreadMessagePill'

const data = vi.hoisted(() => ({
  contacts: {
    kind: 'ready',
    accountId: 'viewer',
    contacts: [{ id: 'peer', name: 'Peer', presence: { kind: 'online' } }]
  },
  chat: {
    status: 'ready',
    accountId: 'viewer',
    conversationsByPeer: { peer: { id: 'dm', peerAccountId: 'peer', unreadCount: 1 } },
    groups: Array.of<{
      id: string
      unreadCount: number
      folderWorkspaceId: string
      mutedUntil?: string
    }>({ id: 'group', unreadCount: 3, folderWorkspaceId: 'legacy' }),
    botSessionIdsByConversation: { group: ['shared'] }
  },
  bot: { id: 'bot', hostId: 'local', folderWorkspaceId: 'home', name: 'Bot', paused: false },
  offline: false,
  muted: false,
  listeners: new Set<() => void>(),
  listening: {},
  chats: new Array<BotChatTreeChat>()
}))
vi.mock('./conversation-notifications', () => ({ useConversationNotifications: () => {} }))
vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({ snapshot: data.contacts })
}))
vi.mock('@/components/people/use-chat-store-selection', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useChatStoreSelection: (select: (s: typeof data.chat) => unknown) =>
      select(
        useSyncExternalStore(
          (listener) => {
            data.listeners.add(listener)
            return () => data.listeners.delete(listener)
          },
          () => data.chat
        )
      )
  }
})
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [data.bot],
  useBotHomeWorkspaces: () => [
    { id: 'home', isUnread: true },
    { id: 'legacy', isUnread: true }
  ]
}))
vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => [{ folderWorkspaceId: 'legacy', members: [], id: 'old' }]
}))
// The real hook reads the list from the bot's host; what it does with the numbers is the shared rule.
vi.mock('@/components/bots/use-bot-chat-tree', async () => {
  const { withBotChatUnreadMarks } = await import('../../../../shared/bots/bot-chat-unread-marks')
  const { useMessageCounts: counts } = await import('./message-counts')
  return {
    useBotOwnChatTree: () => {
      const sharedSessions = counts((s) => s.sharedSessions)
      const unheard = Object.fromEntries(
        Object.entries<{ unread: number }>(data.listening).map(([id, { unread }]) => [id, unread])
      )
      return {
        chats: withBotChatUnreadMarks(data.chats, { muted: data.muted, sharedSessions, unheard })
      }
    }
  }
})
vi.mock('@/components/bots/use-chat-topics', () => ({
  useBotMuted: () => data.muted,
  useBotChatArchives: () => null
}))
vi.mock('@/components/bots/bot-sidebar-entry-keys', async (importOriginal) => ({
  ...(await importOriginal<typeof entryKeys>()),
  getHostKeyedBotSidebarEntries: (_bots: unknown[], groups: unknown[]) => {
    expect(groups).toHaveLength(0)
    return [{ kind: 'bot', id: 'local/bot', bot: data.bot, home: { isUnread: true } }]
  }
}))
vi.mock('@/lib/bot-host-views', async (importOriginal) => ({
  ...(await importOriginal<typeof botHostViews>()),
  useBotHostOffline: () => data.offline
}))

const unreadChat = (chatId: string, extra: Partial<BotChatTreeChat> = {}): BotChatTreeChat =>
  chat(chatId, chatId, 'side', {}, { unread: true, turnDone: { paneKey: chatId, at: 1 }, ...extra })

beforeEach(() => {
  data.offline = false
  data.muted = false
  data.listening = {}
  data.bot = { id: 'bot', hostId: 'local', folderWorkspaceId: 'home', name: 'Bot', paused: false }
  data.chats = ['first', 'second', 'shared', 'first'].map((chatId) => unreadChat(chatId))
})
afterEach(() => {
  cleanup()
  resetMessageCountsForTests()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const readConversations = (): void => {
  const { peer } = data.chat.conversationsByPeer
  data.chat = {
    ...data.chat,
    conversationsByPeer: { peer: { ...peer, unreadCount: 0 } },
    groups: data.chat.groups.map((group) => ({ ...group, unreadCount: 0 }))
  }
  data.listeners.forEach((listener) => listener())
}
const rowTotal = (): number =>
  [...useMessageCounts.getState().rows.values()].reduce((sum, count) => sum + count, 0)
const messageTotal = (): number => selectUnreadMessageTotal(useMessageCounts.getState())

function BotRowPill(): React.JSX.Element {
  const count = useMessageCounts((s) => s.rows.get('local/bot') ?? 0)
  return (
    <>
      <MessageUnreadSync />
      <UnreadMessagePill count={count} rail />
    </>
  )
}
it('publishes each bot row its own pill and one unread-conversations total, deduplicating replayed threads and shared sessions', () => {
  const { container, rerender } = render(<BotRowPill />)
  expect(container.textContent).toBe('2')
  expect(useMessageCounts.getState().rows.get('local/bot')).toBe(2)
  // Conversation cursors (1 DM + 3 group) and the bot's replies are unread conversations for the Dock; they
  // are no row's pill, and the legacy group's row is no conversation.
  expect(useMessageCounts.getState().rows.has('conversations')).toBe(false)
  expect(sumUnreadTargets(useMessageCounts.getState().targets.get('conversations') ?? [])).toBe(4)
  expect(sumUnreadTargets(useMessageCounts.getState().targets.get('local/bot') ?? [])).toBe(2)
  expect(messageTotal()).toBe(6)
  expect(rowTotal()).toBe(2)
  data.chats = [...data.chats]
  rerender(<BotRowPill />)
  expect(container.textContent).toBe('2')
  expect(messageTotal()).toBe(6)
  act(readConversations)
  data.chats = data.chats.map((chat) => ({ ...chat, unread: false }))
  rerender(<BotRowPill />)
  expect(rowTotal()).toBe(0)
  expect(messageTotal()).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})

it('does not count a terminal bell on a bot home with no unread chats', () => {
  act(readConversations)
  data.chats = []
  const { container } = render(<BotRowPill />)
  expect(rowTotal()).toBe(0)
  expect(messageTotal()).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})

const botKeys = (): string[] =>
  selectUnreadTargets(useMessageCounts.getState()).flatMap((target) =>
    target.kind === 'bot' ? [target.chat.chatId] : []
  )

it.each([
  ['a finished automation run', { origin: 'automation' }],
  ['a closed chat', { closed: true }]
] as const)('leaves out %s, which has no row to open', (_name, extra) => {
  data.chats = [unreadChat('listed'), unreadChat('hidden', extra)]
  render(<BotRowPill />)
  expect(botKeys()).toEqual(['listed'])
  expect(messageTotal()).toBe(1)
  expect(rowTotal()).toBe(1)
})

it('counts a /clear successor once, under the root chat its row shows', () => {
  data.chats = [unreadChat('root', { liveSessionId: 'successor' }), unreadChat('successor')]
  render(<BotRowPill />)
  expect(botKeys()).toEqual(['root'])
  expect(messageTotal()).toBe(1)
})

it('counts a former Home, which its history row still opens', () => {
  data.chats = [unreadChat('old-home', { origin: 'home', formerHomeAt: 5 })]
  render(<BotRowPill />)
  expect(botKeys()).toEqual(['old-home'])
})

it('turns a muted bot into a dot that adds nothing, and its notifications quiet', () => {
  data.muted = true
  render(<BotRowPill />)
  expect(messageTotal()).toBe(0)
  expect(rowTotal()).toBe(0)
  expect(useMessageCounts.getState().dots.has('local/bot')).toBe(true)
  expect(
    isWorktreeNotificationDeliveryMuted({ notificationsMutedByWorktree: {} }, 'folder:home')
  ).toBe(true)
})

it('leaves a muted conversation out of the total', () => {
  const { chat } = data
  data.chats = []
  data.chat = {
    ...chat,
    groups: [
      { id: 'group', unreadCount: 3, folderWorkspaceId: 'legacy' },
      {
        id: 'quiet',
        unreadCount: 7,
        folderWorkspaceId: '',
        mutedUntil: '9999-12-31T23:59:59Z'
      }
    ],
    conversationsByPeer: { peer: { ...chat.conversationsByPeer.peer, unreadCount: 1 } }
  }
  render(<BotRowPill />)
  data.chat = chat
  expect(messageTotal()).toBe(4)
})

it('counts no cached reply of a bot whose computer cannot be reached', () => {
  data.offline = true
  render(<BotRowPill />)
  expect(messageTotal()).toBe(0)
})

it('counts only Home for a bot that keeps to a single session', () => {
  data.bot = Object.assign({}, data.bot, {
    chiefOfStaff: { ...DISABLED_CHIEF_OF_STAFF_CONFIG, singleSession: true }
  })
  data.chats = [unreadChat('home', { origin: 'home' }), unreadChat('side')]
  render(<BotRowPill />)
  expect(botKeys()).toEqual(['home'])
})

it('counts unread Listening tips only under a chat the bot lists', () => {
  data.chats = [chat('heard', 'heard', 'side', {})]
  const thread = (id: string) => ({ session: { id, bot: data.bot }, unread: 2 })
  data.listening = { heard: thread('heard'), gone: thread('gone') }
  render(<BotRowPill />)
  expect(botKeys()).toEqual(['heard'])
  expect(messageTotal()).toBe(2)
})

it('stops counting a bot once Bot options hide it, and counts it again when shown', () => {
  data.bot = { ...data.bot, paused: true }
  const view = useAppStore.getState().botSidebarView
  render(<BotRowPill />)
  expect(messageTotal()).toBe(2)
  act(() => useAppStore.setState({ botSidebarView: { ...view, hidePausedBots: true } }))
  expect(messageTotal()).toBe(0)
  act(() => useAppStore.setState({ botSidebarView: view, botsVisibleHostIds: [] }))
  expect(messageTotal()).toBe(0)
  // Hide sleeping never hides an unread bot, so it stays counted.
  act(() =>
    useAppStore.setState({
      botSidebarView: { ...view, hideSleepingBots: true },
      botsVisibleHostIds: null
    })
  )
  expect(messageTotal()).toBe(2)
})
