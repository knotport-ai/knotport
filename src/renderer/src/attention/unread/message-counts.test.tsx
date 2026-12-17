// @vitest-environment happy-dom
import { createConversationClickQueue } from './conversation-click-queue'
import { countBotReplies, botReplyReceiptKey } from '../../../../shared/bots/bot-unread-replies'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { UnreadMessagePill } from './UnreadMessagePill'
import { conversationUnreadTotal } from './message-counts'
import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'
import { createConversationNotices, openConversationNotice } from './conversation-notifications'
import type { ChatSnapshot, MessageView } from '../../../../shared/conversations/chat-view'
import { fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PersonSidebarRow } from '@/components/people/PersonSidebarRow'

const contacts = fixtureContacts(2)
const people = readySnapshot(contacts)
const peer = contacts[0]!
const accountId = 'acct_fixture_self'
const viewer = useAppStore.getState()
function snapshot(seq: number, unread = 1, muted = false): ChatSnapshot {
  const conv = {
    id: 'direct',
    peerAccountId: peer.id,
    readSequence: seq - unread,
    unreadCount: unread,
    mutedUntil: muted ? '2099-01-01' : null,
    lastMessage: { senderId: peer.id, serverSeq: seq, body: 'Lunch by the harbor?' }
  }
  const group = {
    id: 'group',
    title: 'Weekend',
    members: [],
    readSequence: 0,
    unreadCount: 3,
    lastMessage: { senderId: peer.id, serverSeq: seq, body: 'Train tickets' }
  }
  return {
    status: 'ready',
    accountId,
    conversationsByPeer: { [peer.id]: conv },
    groups: [group, group]
  } as unknown as ChatSnapshot
}
function applied(seq: number): MessageView[] {
  return [
    { conversationId: 'direct', body: 'Lunch by the harbor?' },
    { conversationId: 'group', body: 'Train tickets' }
  ].map((entry) => ({ ...entry, senderId: peer.id, serverSeq: seq })) as unknown as MessageView[]
}
afterEach(cleanup)

it('sums server counts once, deduplicates turns across retries and clears receipts', () => {
  const peers = new Set([peer.id])
  expect(conversationUnreadTotal({ status: 'off' }, peers)).toBe(0)
  expect(conversationUnreadTotal(snapshot(5), peers)).toBe(4)
  expect(conversationUnreadTotal(snapshot(5, 0), peers)).toBe(3)
  const turn = (at: number) => ({
    chatId: 'thread',
    turnDone: { paneKey: 'pane', at },
    unread: true,
    lastActiveAt: at
  })
  const chat = {
    ...turn(2),
    replyHistory: {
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
  expect(actions.openGroupChat).toHaveBeenCalledWith({ accountId, conversationId: 'group' })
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
  'keeps presence separate from the capped count in a narrow %s row',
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
              contact={{ ...peer, name }}
              now={Date.now()}
              onOpen={() => {}}
              unreadCount={105}
            />
          ))}
          <UnreadMessagePill count={0} />
        </div>
      </TooltipProvider>
    )
    const rows = container.querySelectorAll('[data-person-row]')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const pill = row.querySelector('[data-unread-message-pill]')
      expect(pill?.textContent).toBe('99+')
      expect(pill?.getAttribute('aria-label')).toBe('105 unread messages')
      expect(row.querySelector('[data-person-online]')).not.toBeNull()
      expect(row.querySelector('.truncate.font-bold')).not.toBeNull()
    }
    expect(container.querySelectorAll('[data-unread-message-pill]')).toHaveLength(2)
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
