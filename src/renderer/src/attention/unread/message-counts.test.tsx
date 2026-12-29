// @vitest-environment happy-dom
import { createConversationClickQueue } from './conversation-click-queue'
import { botReplyReceiptKey } from '../../../../shared/bots/bot-unread-replies'
import { countBotReplies } from '../../../../shared/bots/bot-unread-replies.test-fixture'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { conversationUnreadTargets, sumUnreadTargets } from './message-counts'
import { UnreadMessagePill } from './UnreadMessagePill'
import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'
import { createConversationNotices, openConversationNotice } from './conversation-notifications'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type ChatSnapshot,
  type DirectConversationView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PersonSidebarRow } from '@/components/people/PersonSidebarRow'

const contacts = fixtureContacts(2)
const people = readySnapshot(contacts)
const peer = contacts[0]!
const accountId = AccountIdSchema.parse('acct_fixture_self')
const directId = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')
const groupId = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445567')
const viewer = useAppStore.getState()

function applied(seq: number): [MessageView, MessageView] {
  const message = (conversationId: MessageView['conversationId'], body: string): MessageView => ({
    conversationId,
    body,
    clientId: ClientMessageIdSchema.parse(
      `550e8400-e29b-41d4-${conversationId === directId ? 'a716' : 'a717'}-${String(seq).padStart(12, '0')}`
    ),
    serverId: null,
    senderId: peer.id,
    serverSeq: seq,
    createdAt: '2026-12-16T12:00:00Z',
    state: 'delivered',
    failureReason: null
  })
  return [message(directId, 'Lunch by the harbor?'), message(groupId, 'Train tickets')]
}

function snapshot(seq: number, unread = 1, muted = false): ChatSnapshot {
  const [directMessage, groupMessage] = applied(seq)
  const conv: DirectConversationView = {
    id: directId,
    peerAccountId: peer.id,
    peerActive: true,
    peerDeliveredSequence: 0,
    peerReadSequence: 0,
    readOutboxSequence: 0,
    latestSequence: seq,
    deliveredSequence: seq,
    readSequence: seq - unread,
    unreadCount: unread,
    mutedUntil: muted ? '2099-01-01' : undefined,
    lastMessage: directMessage,
    updatedAt: directMessage.createdAt
  }
  const group: GroupConversationView = {
    id: groupId,
    kind: 'group',
    title: 'Weekend',
    groupAvatarAsset: null,
    origin: 'native',
    syncState: 'synced',
    folderWorkspaceId: null,
    speakingMode: 'when_mentioned',
    closedAt: null,
    closedByAccountId: null,
    members: [],
    botMembers: [],
    needsYouCount: 0,
    sidebarOrder: null,
    latestSequence: seq,
    deliveredSequence: seq,
    readSequence: 0,
    unreadCount: 3,
    lastMessage: groupMessage,
    updatedAt: groupMessage.createdAt
  }
  return {
    status: 'ready',
    accountId,
    reachable: true,
    realtimeConnected: true,
    revision: seq,
    conversationsByPeer: { [peer.id]: conv },
    groups: [group, group]
  }
}
afterEach(cleanup)

it('sums server counts once, deduplicates turns across retries and clears receipts', () => {
  const targets = (chat: ChatSnapshot, contactIds = [peer.id]) =>
    chat.status === 'ready' ? conversationUnreadTargets(chat, contactIds) : []
  expect(targets(snapshot(5)).map(({ kind, count }) => [kind, count])).toEqual([
    ['person', 1],
    ['group', 3]
  ])
  expect(sumUnreadTargets(targets(snapshot(5, 0)))).toBe(3)
  // Someone who is no longer a contact has no row in People, so their messages can't be opened from it.
  expect(sumUnreadTargets(targets(snapshot(5), []))).toBe(3)
  const turn = (at: number) => ({
    chatId: 'thread',
    turnDone: { paneKey: 'pane', at },
    unread: true,
    lastActiveAt: at
  })
  const chat = {
    ...turn(2),
    replyHistory: {
      baseline: 0,
      paneKey: 'pane',
      turns: [
        { id: 'first', at: 1 },
        { id: 'second', at: 2 }
      ]
    }
  }
  expect(countBotReplies('local', [chat, chat], {})).toBe(2)
  expect(
    countBotReplies('local', [chat], {
      [botReplyReceiptKey('local', 'pane')]: { at: 1, sequence: 1 }
    })
  ).toBe(1)
  expect(
    countBotReplies('local', [chat], {
      [botReplyReceiptKey('local', 'pane')]: { at: 2, sequence: 2 }
    })
  ).toBe(0)
  expect([0, 1, 99, 100, 125].map(unreadMessageLabel)).toEqual(['', '1', '99', '99+', '99+'])
})

it('suppresses the focused conversation, skips replays and muted alerts, and routes clicks by account', () => {
  const collect = createConversationNotices()
  const active = {
    ...viewer,
    activeView: 'contact-chat' as const,
    activeContactChat: {
      accountId: people.kind === 'ready' ? people.accountId : peer.id,
      personId: peer.id
    }
  }
  expect(collect(snapshot(2), people, active, true)).toEqual([])
  const group = collect(snapshot(3), people, active, true, applied(3))
  expect(group).toHaveLength(1)
  expect(group[0]?.conversation?.title).toContain('Weekend')
  expect(collect(snapshot(3), people, active, false, applied(3))).toEqual([])
  const away = collect(snapshot(4), people, active, false, applied(4))
  expect(away).toHaveLength(2)
  expect(away[0]?.conversation?.preview).toBe('Lunch by the harbor?')
  expect(collect(snapshot(5, 1, true), people, active, false, applied(5))).toHaveLength(1)
  const actions = {
    openContactChat: vi.fn(),
    openGroupChat: vi.fn(),
    selectConversationThread: vi.fn()
  }
  for (const notice of away) {
    openConversationNotice(notice.conversation!.target, snapshot(4), actions)
  }
  expect(actions.openContactChat).toHaveBeenCalledWith({ accountId, personId: peer.id })
  expect(actions.openGroupChat).toHaveBeenCalledWith({ accountId, conversationId: groupId })
  openConversationNotice(away[0]!.conversation!.target, { status: 'off' }, actions)
  expect(actions.openContactChat).toHaveBeenCalledTimes(1)
  openConversationNotice(
    { ...away[0]!.conversation!.target, threadId: 'discussion' },
    snapshot(4),
    actions
  )
  expect(actions.selectConversationThread).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'people', originId: peer.id }),
    'discussion'
  )
})

it.each(['dark', 'light'])(
  'keeps the capped count on the picture corner of a narrow %s row',
  (theme) => {
    const longNames = [
      'A very long title for a conversation about train reservations',
      String.fromCodePoint(0x65c5, 0x884c).repeat(30)
    ]
    const { container } = render(
      <TooltipProvider>
        <div className={theme} style={{ width: 220 }}>
          {longNames.map((name) => (
            <PersonSidebarRow
              key={name}
              contact={{
                ...peer,
                name,
                conversation: { id: directId, unreadCount: 105 }
              }}
              now={Date.parse('2026-01-05T12:00:00Z')}
              onOpen={() => {}}
            />
          ))}
          <UnreadMessagePill count={0} />
        </div>
      </TooltipProvider>
    )
    const rows = container.querySelectorAll('[data-person-row]')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const badge = row.querySelector('[data-avatar-unread-badge]')
      expect(badge?.textContent).toBe('99+')
      expect(badge?.getAttribute('aria-label')).toBe('105 unread messages')
      // Online presence sits inline beside the name, never as a corner dot on the avatar.
      expect(row.getAttribute('data-person-presence')).toBe('online')
      const onlineDot = row.querySelector('[data-person-online]')
      expect(onlineDot).not.toBeNull()
      expect(row.querySelector('img')?.parentElement?.parentElement?.contains(onlineDot)).toBe(
        false
      )
      expect(row.querySelector('[data-unread-message-pill]')).toBeNull()
      expect(row.querySelector('[data-slot="fade-text"].font-bold')).not.toBeNull()
    }
    expect(container.querySelectorAll('[data-avatar-unread-badge]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-unread-message-pill]')).toHaveLength(0)
  }
)

it('silently hydrates cached history on account change and filters events before coalescing', () => {
  const collect = createConversationNotices()
  const cached = snapshot(15)
  if (cached.status !== 'ready') {
    throw new Error('missing snapshot')
  }
  const empty = { ...cached, conversationsByPeer: {}, groups: [] }
  expect(collect({ ...empty, accountId: peer.id }, people, viewer, false)).toEqual([])
  expect(collect(empty, people, viewer, false)).toEqual([])
  expect(collect(cached, people, viewer, false)).toEqual([])
  expect(collect(cached, people, viewer, false, applied(15))).toEqual([])
  const incoming = applied(16)[0]!
  const event = {
    ...incoming,
    kind: 'event' as const,
    senderKind: 'system' as const,
    serverSeq: 17,
    body: 'New member'
  }
  const batch = [incoming, incoming, event]
  const next = snapshot(17, 2)
  if (next.status !== 'ready') {
    throw new Error('missing snapshot')
  }
  next.conversationsByPeer[peer.id]!.lastMessage = event
  const notices = collect(next, people, viewer, false, batch)
  expect(notices).toHaveLength(1)
  expect(notices[0]?.conversation?.preview).toBe(incoming.body)
  expect(collect(next, people, viewer, false, batch)).toEqual([])
})

it('retains clicks through loading and offers account selection without crossing accounts', () => {
  const ready = snapshot(1)
  if (ready.status !== 'ready') {
    throw new Error('missing snapshot')
  }
  const target = {
    accountId: ready.accountId,
    conversationId: ready.conversationsByPeer[peer.id]!.id
  }
  let current: ChatSnapshot = { status: 'off' }
  let roster: typeof people = { kind: 'loading', connection: 'connecting' }
  const open = vi.fn(() => true),
    switchAccount = vi.fn()
  const queue = createConversationClickQueue(
    () => current,
    () => roster,
    open,
    switchAccount
  )
  queue.enqueue(target)
  expect(open).not.toHaveBeenCalled()
  current = { ...ready, accountId: peer.id }
  queue.check()
  queue.check()
  expect(switchAccount).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  current = { ...ready, conversationsByPeer: {} }
  queue.check()
  current = ready
  queue.check()
  expect(open).not.toHaveBeenCalled()
  roster = people
  queue.check()
  queue.check()
  expect(open).toHaveBeenCalledExactlyOnceWith(target, ready)
})

it('never notifies about the turns of a discussion, only about the card that opened it', () => {
  const collect = createConversationNotices()
  collect(snapshot(5), people, viewer, false)
  const [turn] = applied(6)
  const asTurn = {
    ...turn,
    senderKind: 'bot' as const,
    kind: 'bot_reply' as const,
    metadata: { discussion_id: 'delegation', discussion_turn: 1, thread: { id: 'disc_1' } }
  }
  expect(collect(snapshot(6), people, viewer, false, [asTurn])).toEqual([])

  const [card] = applied(7)
  const asCard = {
    ...card,
    kind: 'delegation' as const,
    metadata: { delegation_id: 'delegation', discussion_thread_id: 'disc_1' }
  }
  expect(collect(snapshot(7), people, viewer, false, [asCard])).toHaveLength(1)
})
