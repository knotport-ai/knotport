// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageUnreadSync } from './MessageUnreadSync'
import { useMessageCounts } from './message-counts'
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

function Total(): React.JSX.Element {
  const total = useMessageCounts((s) => s.total)
  return (
    <>
      <MessageUnreadSync />
      <UnreadMessagePill count={total} rail />
    </>
  )
}
it('keeps one absolute total across the three lists, migrated groups and replayed threads', () => {
  const { container, rerender } = render(<Total />)
  expect(container.textContent).toBe('6')
  expect(useMessageCounts.getState().rows.get('local/bot')).toBe(2)
  data.chats = [...data.chats]
  rerender(<Total />)
  expect(container.textContent).toBe('6')
  data.chat.groups[0]!.unreadCount = 0
  data.chat.conversationsByPeer.peer.unreadCount = 0
  data.chats = data.chats.map((chat) => ({ ...chat, unread: false }))
  rerender(<Total />)
  expect(useMessageCounts.getState().total).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})

it('does not count a terminal bell on a bot home with no unread chats', () => {
  data.chat.groups[0]!.unreadCount = 0
  data.chat.conversationsByPeer.peer.unreadCount = 0
  data.chats = []
  const { container } = render(<Total />)
  expect(useMessageCounts.getState().total).toBe(0)
  expect(container.querySelector('[data-unread-message-pill]')).toBeNull()
})
