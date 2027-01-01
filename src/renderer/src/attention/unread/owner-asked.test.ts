// Which chat messages reach their owner at any hour: only answers to what they themselves asked within
// the hour. Naming the owner is not one.
import { describe, expect, it, vi } from 'vitest'
import { fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatSnapshot,
  type MessageMentionView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { RecentAsks } from '../../../../shared/attention/owner-asked'
import type { NotificationDispatchResult } from '../../../../shared/notifications/notification-settings-types'
import { createConversationNotices, deliverConversationNotice } from './conversation-notifications'
import { chatTurnOf } from './owner-asked'

const OWNER = AccountIdSchema.parse('acct_fixture_self')
const [KIM, LEE] = fixtureContacts(2).map(({ id }) => id)
const SCOUT = BotIdSchema.parse('0193a5e0-7c4b-7000-8a10-0000000000b1')
const CLERK = BotIdSchema.parse('0193a5e0-7c4b-7000-8a10-0000000000b2')
const GROUP = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445567')
const OTHER = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445568')
const NOON = Date.parse('2026-12-16T12:00:00Z')
const MINUTE = 60_000

const uuid = (seq: number): string => `0193a5e0-7c4b-7000-8a10-${String(seq).padStart(12, '0')}`
const serverId = (seq: number) => ServerMessageIdSchema.parse(uuid(seq))

/** The `seq`th message of the group, that many minutes after noon. */
const message = (seq: number, minutes: number, over: Partial<MessageView> = {}): MessageView => ({
  conversationId: GROUP,
  clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${String(seq).padStart(12, '0')}`),
  serverId: serverId(seq),
  serverSeq: seq,
  senderId: KIM!,
  body: 'Here you go',
  createdAt: new Date(NOON + minutes * MINUTE).toISOString(),
  state: 'delivered',
  failureReason: null,
  ...over
})
const naming = (...bots: (typeof SCOUT)[]): Pick<MessageView, 'mentions'> => ({
  mentions: bots.map((botId): MessageMentionView => ({ kind: 'bot', botId, label: 'Bot' }))
})
const by = (botId: typeof SCOUT): Partial<MessageView> => ({
  senderKind: 'bot',
  senderBotId: botId
})
const replyTo = (seq: number): Partial<MessageView> => ({ replyToMessageId: serverId(seq) })
const inThread = (id: string): Partial<MessageView> => ({ metadata: { thread: { id } } })
const quoting = (seq: number): Partial<MessageView> => ({
  metadata: { quote: { message_id: uuid(seq), snippet: 'Which gate?' } }
})

/** Whether the last of these answers its owner. */
const answers = (...messages: MessageView[]): boolean => {
  const asks = new RecentAsks(OWNER)
  asks.note(messages.map(chatTurnOf))
  return asks.answers(chatTurnOf(messages.at(-1)!))
}

describe('a person’s message', () => {
  const asked = message(1, 0, { senderId: OWNER })

  it.each([
    ['a reply', replyTo(1)],
    ['a quote', quoting(1)]
  ])('answers with %s to what the owner wrote, for an hour', (_, over) => {
    expect(answers(asked, message(2, 60, over))).toBe(true)
    expect(answers(asked, message(2, 61, over))).toBe(false)
  })

  it('answers nobody by coming after what the owner wrote', () => {
    expect(answers(asked, message(2, 1))).toBe(false)
  })

  it('is somebody else’s answer when it replies to them', () => {
    expect(answers(asked, message(2, 1, { senderId: LEE }), message(3, 2, replyTo(2)))).toBe(false)
  })

  it('is no answer for naming the owner', () => {
    const mentions: MessageMentionView[] = [{ kind: 'person', accountId: OWNER, label: 'You' }]
    expect(answers(message(2, 1, { mentions }))).toBe(false)
    expect(answers(asked, message(2, 1, { mentions }))).toBe(false)
  })
})

describe('a bot’s message', () => {
  const asked = message(1, 0, { senderId: OWNER, ...naming(SCOUT) })

  it('answers the owner who named it, for an hour', () => {
    expect(answers(asked, message(2, 60, by(SCOUT)))).toBe(true)
    expect(answers(asked, message(2, 61, by(SCOUT)))).toBe(false)
  })

  it('is no answer when they named another one, or none', () => {
    expect(answers(asked, message(2, 1, by(CLERK)))).toBe(false)
    expect(answers(message(1, 0, { senderId: OWNER }), message(2, 1, by(SCOUT)))).toBe(false)
  })

  it('answers whoever named it last', () => {
    const later = message(2, 1, naming(SCOUT))
    expect(answers(asked, later, message(3, 2, by(SCOUT)))).toBe(false)
    // One it replies to goes before that.
    expect(answers(asked, later, message(3, 2, { ...by(SCOUT), ...replyTo(1) }))).toBe(true)
    expect(answers(asked, later, message(3, 2, { ...by(SCOUT), ...replyTo(2) }))).toBe(false)
  })

  it('answers only in the chat it was asked in, and only what came before', () => {
    expect(answers({ ...asked, conversationId: OTHER }, message(2, 1, by(SCOUT)))).toBe(false)
    expect(answers({ ...asked, serverSeq: 3 }, message(2, 1, by(SCOUT)))).toBe(false)
  })

  it.each([
    ['in one thread, asked in another', inThread('one'), inThread('two')],
    ['in the chat, asked in a thread', inThread('one'), {}],
    ['in a thread, asked in the chat', {}, inThread('two')],
    ['in a discussion, asked in the chat', {}, { metadata: { discussion_id: 'talk' } }]
  ])('answers nobody %s, unless it names what it answers', (_, there, here) => {
    const ask = { ...asked, ...there }
    expect(answers(ask, message(2, 1, { ...by(SCOUT), ...here }))).toBe(false)
    expect(answers(ask, message(2, 1, { ...by(SCOUT), ...here, ...replyTo(1) }))).toBe(true)
    expect(answers({ ...asked, ...here }, message(2, 1, { ...by(SCOUT), ...here }))).toBe(true)
  })

  it('answers whoever named it last in its own thread', () => {
    const mine = { ...asked, ...inThread('one') }
    const elsewhere = message(2, 1, { ...naming(SCOUT), ...inThread('two') })
    const spoken = (thread: string) => message(3, 2, { ...by(SCOUT), ...inThread(thread) })
    expect(answers(mine, elsewhere, spoken('one'))).toBe(true)
    expect(answers(mine, elsewhere, spoken('two'))).toBe(false)
  })
})

describe('the notice for it', () => {
  const people = readySnapshot(fixtureContacts(2))
  const viewer = useAppStore.getState()
  const chat = (last: MessageView): ChatSnapshot => {
    const latestSequence = last.serverSeq ?? 0
    return {
      status: 'ready',
      accountId: OWNER,
      reachable: true,
      realtimeConnected: true,
      revision: latestSequence,
      conversationsByPeer: {},
      groups: [
        {
          id: GROUP,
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
          latestSequence,
          deliveredSequence: latestSequence,
          readSequence: 0,
          unreadCount: 1,
          lastMessage: last,
          updatedAt: last.createdAt
        }
      ]
    }
  }
  const before = message(1, -90)
  const collector = (known?: readonly MessageView[]) => {
    const collect = createConversationNotices(known && (() => known))
    collect(chat(before), people, viewer, false)
    return (...batch: MessageView[]) => collect(chat(batch.at(-1)!), people, viewer, false, batch)
  }
  const asksOf = (notices: ReturnType<ReturnType<typeof collector>>) =>
    notices.map(({ ownerAsked }) => ownerAsked)
  const asked = message(2, 0, { senderId: OWNER })

  it('says so, and says nothing of it otherwise', () => {
    const come = collector()
    expect(come(asked)).toEqual([])
    expect(asksOf(come(message(3, 1, replyTo(2))))).toEqual([true])
    expect(asksOf(collector()(message(3, 1)))).toEqual([undefined])
  })

  const answer = message(3, 1, { ...replyTo(2), body: 'Gate four', ...inThread('gates') })
  const NAMED: MessageMentionView[] = [{ kind: 'person', accountId: OWNER, label: 'You' }]
  const naming4 = message(4, 1, { senderId: LEE, body: '@You lunch?', mentions: NAMED })
  const key = (seq: number): string => ['conversation', OWNER, GROUP, seq].join(':')

  it('keeps the answer’s own words apart from what came after it', () => {
    const [notice, ...more] = collector()(asked, answer, naming4)
    expect(more).toEqual([])
    // Naming the owner makes no answer of a message, whatever came with it.
    expect(notice).toMatchObject({
      notificationId: key(4),
      conversation: { target: { conversationId: GROUP }, preview: '@You lunch?' },
      answer: {
        ownerAsked: true,
        notificationId: key(3),
        attentionKey: key(3),
        conversation: { target: { threadId: 'gates' }, preview: 'Gate four' }
      }
    })
    expect(notice).not.toHaveProperty('ownerAsked')
    expect(notice?.conversation?.target).not.toHaveProperty('threadId')
  })

  it('is the answer’s when that came last, or the last of them when there were two', () => {
    const last = {
      ...answer,
      serverSeq: 5,
      serverId: serverId(5),
      clientId: message(5, 1).clientId
    }
    const [alone] = collector()(asked, naming4, last)
    expect(alone).toMatchObject({ ownerAsked: true, notificationId: key(5) })
    expect(alone).not.toHaveProperty('answer')
    const [both] = collector()(asked, answer, last, message(6, 1), message(7, 1))
    expect(both).toMatchObject({ notificationId: key(7), answer: { notificationId: key(5) } })
  })

  it.each<[string, NotificationDispatchResult, string[]]>([
    ['waits for the morning', { delivered: false, reason: 'held' }, [key(4), key(3)]],
    ['is shown', { delivered: true }, [key(4)]],
    ['is shown nowhere', { delivered: false, reason: 'source-disabled' }, [key(4)]]
  ])('tells of the answer by itself only when the last message %s', async (_, result, told) => {
    const dispatched: string[] = []
    const dispatch = vi.fn(async (request: { notificationId?: string }) => {
      expect(request).not.toHaveProperty('answer')
      dispatched.push(request.notificationId!)
      return dispatched.length === 1 ? result : { delivered: false }
    })
    vi.stubGlobal('window', { api: { notifications: { dispatch } } })
    const [notice] = collector()(asked, answer, naming4)
    deliverConversationNotice(notice!, { customSoundId: 'system', customSoundVolume: null })
    await new Promise((resolve) => setTimeout(resolve, 0))
    vi.unstubAllGlobals()
    expect(dispatched).toEqual(told)
  })

  it('knows what the owner asked before this window opened', () => {
    expect(asksOf(collector([asked])(message(3, 1, replyTo(2))))).toEqual([true])
    expect(asksOf(collector([])(message(3, 1, replyTo(2))))).toEqual([undefined])
  })
})
