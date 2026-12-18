// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageUnreadSync } from './MessageUnreadSync'
import { selectUnreadMessageTotal, useMessageCounts } from './message-counts'
import { UnreadMessagePill } from './UnreadMessagePill'

const data = vi.hoisted(() => ({
  contacts: { kind: 'ready', accountId: 'viewer', contacts: [{ id: 'peer' }] },
  chat: {
    status: 'ready',
    accountId: 'viewer',
    conversationsByPeer: { peer: { id: 'dm', peerAccountId: 'peer', unreadCount: 1 } },
    groups: [{ id: 'group', unreadCount: 3, folderWorkspaceId: 'legacy' }],
    botSessionIdsByConversation: { group: ['shared'] }
  },
  bot: { id: 'bot', hostId: 'local', folderWorkspaceId: 'home' },
  chats: ['first', 'second', 'shared', 'first'].map((chatId) => ({
    chatId,
    lastActiveAt: 1,
    turnDone: { paneKey: chatId, at: 1 },
    unread: true
  }))
}))
vi.mock('./conversation-notifications', () => ({ useConversationNotifications: () => {} }))
vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({ snapshot: data.contacts })
}))
vi.mock('@/components/people/use-chat-store-selection', () => ({
  useChatStoreSelection: (select: (s: typeof data.chat) => unknown) => select(data.chat)
}))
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
vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotChatTree: () => ({ chats: data.chats })
}))
vi.mock('@/components/bots/bot-sidebar-entry-keys', () => ({
  getHostKeyedBotSidebarEntries: (_bots: unknown[], groups: unknown[]) => {
    expect(groups).toHaveLength(0)
    return [{ kind: 'bot', id: 'local/bot', bot: data.bot, home: { isUnread: true } }]
  }
}))
vi.mock('@/store', () => ({
  useAppStore: () => ({})
}))
vi.mock('@/components/listening/listening-store', () => ({ useListening: () => 0 }))
afterEach(cleanup)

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
  expect(useMessageCounts.getState().messages.get('conversations')).toBe(4)
  expect(useMessageCounts.getState().messages.get('local/bot')).toBe(2)
  expect(messageTotal()).toBe(6)
  expect(rowTotal()).toBe(2)
  data.chats = [...data.chats]
  rerender(<BotRowPill />)
  expect(container.textContent).toBe('2')
  expect(messageTotal()).toBe(6)
  data.chat.groups[0]!.unreadCount = 0
  data.chat.conversationsByPeer.peer.unreadCount = 0
  data.chats = data.chats.map((chat) => ({ ...chat, unread: false }))
  rerender(<BotRowPill />)
  expect(rowTotal()).toBe(0)
  expect(messageTotal()).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})

it('does not count a terminal bell on a bot home with no unread chats', () => {
  data.chat.groups[0]!.unreadCount = 0
  data.chat.conversationsByPeer.peer.unreadCount = 0
  data.chats = []
  const { container } = render(<BotRowPill />)
  expect(rowTotal()).toBe(0)
  expect(messageTotal()).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})
