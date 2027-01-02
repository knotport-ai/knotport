// Accepted invites against a real chat store and a real saved-invite file; only the service is made up.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import type {
  ConversationSnapshot,
  SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type { AccountId } from '../../../shared/conversations/people'
import { PendingInviteStore } from '../../startup/pending-invite-store'
import { ChatService } from '../chat/chat-service'
import { FakeRealtimeSocket } from '../chat/chat-service-socket.test-fixture'
import { AVA, BEN, makeConversation, makeServerMessage } from '../chat/chat-store-test-fixtures'
import { ChatStore } from '../chat/chat-store'
import { wrapChatStoreAsSession } from '../chat/chat-store.test-fixture'
import { chatSyncClient } from '../chat/chat-sync-client'
import { withDesktopSocialSession } from '../desktop-social-session-fence'
import type { SyncAuth } from '../people-sync-client'
import { desktopInvites } from './desktop-invites'
import { inviteCloudRoutes } from './invite-cloud-routes'
import { installSavedInvites } from './saved-invites-slot'

const TOKEN = `g_${'Cd4-'.repeat(8)}`
const NEWER = `p_${'Ab3_'.repeat(8)}`
const CHAT = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-000000000002')
const OLD_CHAT = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-000000000001')
const ACCEPT = { invite: TOKEN, accountId: AVA }

let folder: string
const closers: (() => void)[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'desktop-invites-'))
})
afterEach(async () => {
  closers.splice(0).forEach((close) => close())
  await rm(folder, { recursive: true, force: true })
})

const savedInvites = (): PendingInviteStore =>
  new PendingInviteStore(() => join(folder, 'pending-invite.json'))

function chatOf(id: ConversationId, change: Partial<ConversationSnapshot> = {}) {
  const base = makeConversation()
  return { ...base, id, preferences: { ...base.preferences!, conversation_id: id }, ...change }
}
const group = (self: 'active' | 'removed' = 'active'): ConversationSnapshot =>
  chatOf(CHAT, {
    kind: 'group',
    group_title: 'Spring launch',
    members: makeConversation().members.map((member) =>
      member.account_id === AVA ? { ...member, membership_state: self } : member
    )
  })

/** `stored` is on this computer from before; `service.chats` is what the service has now. */
async function desktop(
  redeemed: unknown,
  stored: readonly ConversationSnapshot[] = [],
  /** With a connection that the service pushes through, and this short a time between polls. */
  realtimePollMs?: number
) {
  const service: {
    chats: ConversationSnapshot[]
    account: AccountId | null
    listing: boolean
    /** This many lists fail first. */
    failedLists: number
    events: SyncEventSnapshot[]
    beforeRead: () => Promise<void>
    /** Can fail a sync request, or answer it instead. */
    beforeSync: () => Response | undefined
  } = {
    chats: [...stored],
    account: AVA,
    listing: true,
    failedLists: 0,
    events: [],
    beforeRead: async () => {},
    beforeSync: () => undefined
  }
  let served = 0
  const json = (status: number, body: unknown): Response => Response.json(body, { status })
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname, searchParams } = new URL(String(input))
    if (pathname === '/v2/chat/conversations' && init?.method === 'GET') {
      if (!service.listing || service.failedLists > 0) {
        service.failedLists -= 1
        throw new TypeError('offline')
      }
      return json(200, {
        protocol_version: 2,
        conversations: service.chats,
        latest_messages: [],
        next_cursor: 'cursor:1',
        last_stream_seq: 1,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    if (pathname === '/v2/chat/realtime/ticket' && realtimePollMs) {
      const expires_at = '2026-12-07T22:06:00.000000Z'
      return json(201, { ticket: 'rt_ava', device_id: 'dev_ava', expires_at })
    }
    if (pathname === '/v2/chat/sync') {
      const instead = service.beforeSync()
      if (instead) {
        return instead
      }
      // Events stay until the cursor behind them comes back.
      if (searchParams.get('cursor') === `cursor:after-${served}`) {
        service.events.splice(0, served)
        served = 0
      }
      served = service.events.length
      return json(200, {
        protocol_version: 2,
        events: [...service.events],
        next_cursor: `cursor:after-${served}`,
        last_stream_seq: 2,
        has_more: false,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    const named = service.chats.find((chat) => pathname === `/v2/chat/conversations/${chat.id}`)
    await service.beforeRead()
    return named
      ? json(200, { conversation: named })
      : json(404, { error: { code: 'CHAT_ENTITY_NOT_FOUND' } })
  })
  const withAuth = async <T>(call: (auth: SyncAuth) => Promise<T>) =>
    service.account
      ? {
          status: 'ok' as const,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the made-up service reads no more of it.
          value: await call({
            baseUrl: 'http://127.0.0.1:1',
            accessToken: service.account
          } as SyncAuth)
        }
      : { status: 'off' as const }
  const store = new ChatStore(AVA, ':memory:')
  const chat = new ChatService({
    client: chatSyncClient(fetch),
    account: () => service.account,
    withAuth,
    openStore: () => wrapChatStoreAsSession(store),
    onChanged: () => {},
    socketFactory: () => {
      const socket = new FakeRealtimeSocket()
      queueMicrotask(() => socket.open())
      return socket
    },
    pollMs: realtimePollMs ?? 60_000
  })
  closers.push(() => chat.close())
  chat.accountChanged()
  await chat.syncNow()
  const people = { currentAccount: () => service.account, refresh: vi.fn(async () => {}) }
  const redeem = vi.fn(async () => redeemed)
  const saved = savedInvites()
  // The app installs its store at startup, before People asks for it.
  installSavedInvites(saved)
  const invites = desktopInvites(
    inviteCloudRoutes(redeem),
    withAuth,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: invites use only these members of People.
    (() => ({ people, chat })) as never
  )
  return { service, store, chat, people, redeem, saved, invites, fetch }
}

const JOINED = { status: 'joined', kind: 'group', conversation: group(), conversation_id: CHAT }
const connected = (conversation_id: string | null) => ({
  status: 'connected',
  kind: 'personal',
  contact: { account_id: BEN, display_name: 'Ben' },
  conversation_id
})
const OPENED_GROUP = {
  accountId: AVA,
  accepted: { outcome: 'opened' as const, kind: 'group' as const, conversationId: CHAT }
}
const openedPersonal = (conversationId: ConversationId | null) => ({
  accountId: AVA,
  accepted: {
    outcome: 'opened' as const,
    kind: 'personal' as const,
    accountId: BEN,
    name: 'Ben',
    conversationId
  }
})
const REMOVED: SyncEventSnapshot = {
  stream_seq: 2,
  event_id: '0193a5e2-4f10-7000-8123-000000000002',
  protocol_version: 2,
  type: 'membership.removed',
  critical: true,
  conversation_id: CHAT,
  entity_id: CHAT,
  entity_version: 2,
  occurred_at: '2026-12-07T22:06:00.000000Z',
  payload: { conversation_id: CHAT, account_id: AVA, version: 2, membership_state: 'removed' }
}
const UNREACHABLE = { ok: false, error: { kind: 'unreachable' } }

it.each([
  ['nothing newer came', null],
  ['a newer link came', NEWER]
])(
  'leaves no used invite for the next account, whose chats still load: %s',
  async (_name, newer) => {
    const { service, people, saved, invites, redeem } = await desktop(connected(null))
    await saved.save(TOKEN)
    let finish = (): void => {}
    people.refresh.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const answer = withDesktopSocialSession(
      () => (service.account ? service : null),
      () => true,
      () => invites.redeem(ACCEPT)
    )
    await vi.waitFor(() => expect(people.refresh).toHaveBeenCalled())
    if (newer) {
      await saved.save(newer)
    }
    service.account = null
    // The app starts again while the first account's chats never finished loading.
    expect((await savedInvites().peek())?.invite ?? null).toBe(newer)
    expect((await saved.peek())?.invite ?? null).toBe(newer)
    finish()
    await expect(answer).rejects.toThrow('session changed')
    expect(redeem).toHaveBeenCalledTimes(1)
  }
)

it('keeps the invite when accepting it failed', async () => {
  const { saved, invites, redeem } = await desktop(null)
  await saved.save(TOKEN)
  redeem.mockRejectedValueOnce(new Error('offline'))
  expect(await invites.redeem(ACCEPT)).toEqual(UNREACHABLE)
  expect((await savedInvites().peek())?.invite).toBe(TOKEN)
})

it.each<[string, readonly ConversationSnapshot[]]>([
  ['the service no longer returns it', []],
  ['the service returns it without this account', [group('removed')]]
])('brings back no group this account was removed from: %s', async (_name, chats) => {
  const { service, store, chat, invites, redeem } = await desktop(JOINED)
  service.chats = [group()]
  expect(await invites.redeem(ACCEPT)).toMatchObject({ ok: true })
  expect(store.getGroupView(CHAT)?.title).toBe('Spring launch')

  service.chats = [...chats]
  service.events.push(REMOVED)
  await chat.syncNow()
  expect(store.getGroupView(CHAT)).toBeNull()
  expect(await invites.prepareChat(OPENED_GROUP)).toEqual(UNREACHABLE)
  expect(store.getGroupView(CHAT)).toBeNull()
  expect(store.listGroups()).toEqual([])
  expect(redeem).toHaveBeenCalledTimes(1)
})

it.each<[string, readonly ConversationSnapshot[]]>([
  ['no longer returns it', []],
  ['returns it without this account', [group('removed')]]
])(
  'keeps a group away that removed this account before joining it was answered: the service %s',
  async (_name, chats) => {
    const { service, store, chat, invites, redeem } = await desktop(JOINED)
    redeem.mockImplementationOnce(async () => {
      service.chats = [...chats]
      service.events.push(REMOVED)
      await chat.syncNow()
      // The answer still shows this account as a member.
      return JOINED
    })
    expect(await invites.redeem(ACCEPT)).toMatchObject({
      ok: true,
      value: { redemption: { kind: 'group' }, chatVerified: false }
    })
    expect(store.getGroupView(CHAT)).toBeNull()
    expect(store.listGroups()).toEqual([])
  }
)

it.each<[string, readonly ConversationSnapshot[]]>([
  ['no longer returns it', []],
  ['returns it without this account', [group('removed')]]
])('does not vouch for a joined group still listed here: the service %s', async (_name, chats) => {
  const { service, store, invites, redeem } = await desktop(JOINED)
  store.upsertGroupConversation(group())
  service.chats = [...chats]
  const accepted = { redemption: OPENED_GROUP.accepted, chatVerified: false }
  expect(await invites.redeem(ACCEPT)).toEqual({ ok: true, value: accepted })
  // The removal itself has not arrived, so only the answer above keeps this group from opening.
  expect(store.getGroupView(CHAT)).not.toBeNull()
  expect(await invites.prepareChat(OPENED_GROUP)).toEqual(UNREACHABLE)

  service.chats = [group()]
  expect(await invites.prepareChat(OPENED_GROUP)).toEqual({ ok: true, value: undefined })
  expect(redeem).toHaveBeenCalledTimes(1)
})

it('applies a removal that arrives while the group is being read', async () => {
  const { service, store, chat, invites } = await desktop(JOINED)
  service.chats = [group()]
  let synced = Promise.resolve()
  service.beforeRead = async () => {
    service.events.push(REMOVED)
    synced = chat.syncNow()
    // Time enough for the removal to be applied first, if it did not wait for this read.
    for (let turn = 0; turn < 50; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  await invites.prepareChat(OPENED_GROUP)
  await synced
  expect(store.getGroupView(CHAT)).toBeNull()
})

it('reads a joined group as it is now when its chat is asked for again', async () => {
  const { service, store, invites, redeem } = await desktop(JOINED)
  service.chats = [group()]
  await invites.redeem(ACCEPT)
  store.deleteLocalConversation(CHAT)
  service.chats = [{ ...group(), version: 2, group_title: 'Summer launch' }]
  expect(await invites.prepareChat(OPENED_GROUP)).toEqual({ ok: true, value: undefined })
  expect(store.getGroupView(CHAT)?.title).toBe('Summer launch')
  expect(redeem).toHaveBeenCalledTimes(1)
})

it('moves the history of an older chat with the person into the one the service names', async () => {
  const old = chatOf(OLD_CHAT, { latest_message_sequence: 3, updated_at: '2026-12-09T00:00:00Z' })
  const { service, store, chat, invites } = await desktop(connected(CHAT), [old])
  const message = (seq: number, body: string, id = OLD_CHAT) => ({
    ...makeServerMessage(seq, BEN, body),
    conversation_id: id
  })
  store.applyHistoryPage(OLD_CHAT, [message(3, 'third')], true, null)
  store.applyHistoryPage(OLD_CHAT, [message(1, 'first'), message(2, 'second')], false, 3)
  store.enqueueOutboxMessage({
    conversationId: OLD_CHAT,
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000aa'),
    body: 'not sent yet',
    createdAt: '2026-12-10T00:00:00.000Z'
  })

  service.chats = [chatOf(CHAT)]
  expect(await invites.redeem(ACCEPT)).toMatchObject({ ok: true })
  expect(store.getConversationByPeer(BEN)?.id).toBe(CHAT)
  expect(store.getConversationView(OLD_CHAT)).toBeNull()
  const known = chat.snapshot()
  expect(known.status === 'ready' && known.conversationsByPeer[BEN]?.id).toBe(CHAT)
  const page = () =>
    store.readHistoryPage(CHAT)?.view.messages.map(({ body, state }) => `${body}: ${state}`)
  expect(page()).toEqual(['first: local', 'second: local', 'third: local', 'not sent yet: queued'])
  expect(store.listOutboxHeads().map((entry) => entry.convId)).toEqual([CHAT])

  // The new chat counts its own messages from one, and a late answer about the old chat changes nothing.
  store.applyHistoryPage(
    CHAT,
    [{ ...message(1, 'hello again', CHAT), ...newMessage(), created_at: '2026-12-11T00:00:00Z' }],
    false,
    null
  )
  const late = { ...old, updated_at: '2027-01-01T00:00:00Z' }
  expect(store.refreshConversationSnapshots([late])).toEqual([])
  expect(store.getConversationByPeer(BEN)?.id).toBe(CHAT)
  expect(page()).toContain('hello again: delivered')
  expect(page()).toHaveLength(5)
})

const event = (type: string, payload: Record<string, unknown>): SyncEventSnapshot => ({
  ...REMOVED,
  type,
  payload
})

it('moves to a newer chat that only sync names, and loses nothing that came with it', async () => {
  const old = chatOf(OLD_CHAT, { latest_message_sequence: 2 })
  const { service, store, chat } = await desktop(null, [old])
  const first = { ...makeServerMessage(1, BEN, 'first'), conversation_id: OLD_CHAT }
  const second = { ...makeServerMessage(2, BEN, 'taken back'), conversation_id: OLD_CHAT }
  store.applyHistoryPage(OLD_CHAT, [first, second], false, null)
  store.enqueueOutboxMessage({
    conversationId: OLD_CHAT,
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000aa'),
    body: 'not sent yet',
    createdAt: '2026-12-30T00:00:00.000Z'
  })
  const newer = chatOf(CHAT, { latest_message_sequence: 1 })
  const hello = { ...makeServerMessage(1, BEN, 'hello'), ...newMessage(), conversation_id: CHAT }
  service.chats = [newer]
  service.events.push(
    event('message.deleted', {
      conversation: old,
      message: { ...second, version: 2, deleted_at: '2026-12-08T00:00:00Z' }
    }),
    event('conversation.created', { conversation: newer }),
    event('message.created', { conversation: newer, message: hello })
  )
  await chat.syncNow()
  expect(store.getConversationByPeer(BEN)?.id).toBe(CHAT)
  expect(store.readHistoryPage(CHAT)?.view.messages.map(({ body }) => body)).toEqual([
    'first',
    'hello',
    'not sent yet'
  ])
  const known = chat.snapshot()
  expect(known.status === 'ready' && known.conversationsByPeer[BEN]?.id).toBe(CHAT)
})

it('files what sync says about an older chat never seen here under the one that exists', async () => {
  const { service, store, chat, fetch } = await desktop(null, [chatOf(CHAT)])
  const old = chatOf(OLD_CHAT, { updated_at: '2027-01-01T00:00:00Z' })
  const message = { ...makeServerMessage(1, BEN, 'from before'), conversation_id: OLD_CHAT }
  service.events.push(event('message.created', { conversation: old, message }))
  await chat.syncNow()
  expect(store.getConversationByPeer(BEN)?.id).toBe(CHAT)
  expect(store.readHistoryPage(CHAT)?.view.messages.map(({ body }) => body)).toEqual([
    'from before'
  ])
  // Known from now on, so a second event asks nothing.
  fetch.mockClear()
  service.events.push(event('conversation.updated', { conversation: old }))
  await chat.syncNow()
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/conversations'))).toEqual([])
  expect(store.getConversationByPeer(BEN)?.id).toBe(CHAT)
})

it('keeps its place in sync while the service cannot say which chat exists', async () => {
  const { service, store, chat } = await desktop(null, [chatOf(OLD_CHAT)])
  const head = store.getSyncHead()
  const hello = { ...makeServerMessage(1, BEN, 'hello'), conversation_id: CHAT }
  service.events.push(event('message.created', { conversation: chatOf(CHAT), message: hello }))
  service.listing = false
  await chat.syncNow()
  expect(store.getSyncHead()).toEqual(head)
  expect(store.getConversationByPeer(BEN)?.id).toBe(OLD_CHAT)

  service.listing = true
  service.chats = [chatOf(CHAT)]
  await chat.syncNow()
  expect(store.readHistoryPage(CHAT)?.view.messages.map(({ body }) => body)).toEqual(['hello'])
})

it('loses nothing of a batch when only the first question about the chats fails', async () => {
  const old = chatOf(OLD_CHAT, { latest_message_sequence: 3 })
  const { service, store, chat } = await desktop(null, [old])
  const said = (seq: number, body: string) => ({
    ...makeServerMessage(seq, BEN, body),
    conversation_id: OLD_CHAT
  })
  store.applyHistoryPage(
    OLD_CHAT,
    [said(1, 'first'), said(2, 'taken back'), said(3, 'third')],
    false,
    null
  )
  const head = store.getSyncHead()
  const newer = chatOf(CHAT, { latest_message_sequence: 1 })
  const hello = { ...makeServerMessage(1, BEN, 'hello'), ...newMessage(), conversation_id: CHAT }
  const time = '2026-12-08T00:00:00Z'
  service.chats = [newer]
  service.events.push(
    event('message.deleted', {
      conversation: old,
      message: { ...said(2, ''), version: 2, deleted_at: time }
    }),
    event('message.edited', {
      conversation: old,
      message: { ...said(3, 'third, edited'), version: 2, edited_at: time }
    }),
    event('message.created', { conversation: newer, message: hello })
  )
  service.failedLists = 1
  await chat.syncNow()
  expect(store.getSyncHead()).toEqual(head)
  expect(store.getConversationByPeer(BEN)?.id).toBe(OLD_CHAT)

  await chat.syncNow()
  expect(store.readHistoryPage(CHAT)?.view.messages.map(({ body }) => body)).toEqual([
    'first',
    'third, edited',
    'hello'
  ])
})

it.each<[string, () => Response]>([
  [
    'is lost on the way',
    () => {
      throw new TypeError('timeout')
    }
  ],
  ['is refused for now', () => Response.json({ error: { code: 'UNAVAILABLE' } }, { status: 503 })]
])(
  'asks for a batch again on its own when the request after the question %s',
  async (_name, fail) => {
    const old = chatOf(OLD_CHAT, { latest_message_sequence: 2 })
    const { service, store, chat } = await desktop(null, [old], 20)
    const connected = () => {
      const known = chat.snapshot()
      return known.status === 'ready' && known.realtimeConnected
    }
    await vi.waitFor(() => expect(connected()).toBe(true))
    await chat.syncNow()
    const first = { ...makeServerMessage(1, BEN, 'first'), conversation_id: OLD_CHAT }
    const second = { ...makeServerMessage(2, BEN, 'taken back'), conversation_id: OLD_CHAT }
    store.applyHistoryPage(OLD_CHAT, [first, second], false, null)
    service.chats = [chatOf(CHAT)]
    service.events.push(
      event('message.deleted', {
        conversation: old,
        message: { ...second, version: 2, deleted_at: '2026-12-08T00:00:00Z' }
      }),
      event('conversation.created', { conversation: chatOf(CHAT) })
    )
    let requests = 0
    service.beforeSync = () => {
      requests += 1
      return requests === 2 ? fail() : undefined
    }
    await chat.syncNow()
    expect(requests).toBe(2)
    // The chat has moved already, and the window hears of it without waiting for the rest.
    const known = chat.snapshot()
    expect(known.status === 'ready' && known.conversationsByPeer[BEN]?.id).toBe(CHAT)

    // Still connected, and nothing is pushed.
    await vi.waitFor(() =>
      expect(store.readHistoryPage(CHAT)?.view.messages.map(({ body }) => body)).toEqual(['first'])
    )
    expect(connected()).toBe(true)
    // It stops once everything is here.
    const done = requests
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(requests).toBe(done)
  }
)

const newMessage = () => {
  const { id, client_message_id } = makeServerMessage(900, BEN, '')
  return { id, client_message_id }
}

it('keeps the older chat when the named one cannot be read or is with someone else', async () => {
  const { service, store, invites, people } = await desktop(connected(CHAT), [chatOf(OLD_CHAT)])
  service.chats = []
  expect(await invites.prepareChat(openedPersonal(CHAT))).toEqual(UNREACHABLE)
  service.chats = [{ ...chatOf(CHAT), members: makeConversation().members.slice(0, 1) }]
  expect(await invites.prepareChat(openedPersonal(CHAT))).toEqual(UNREACHABLE)
  expect(store.getConversationByPeer(BEN)?.id).toBe(OLD_CHAT)
  expect(people.refresh).toHaveBeenCalledTimes(2)
})

it('asks the service for no chat it did not name, and for none that is here already', async () => {
  const { invites, fetch } = await desktop(null, [chatOf(CHAT)])
  fetch.mockClear()
  expect(await invites.prepareChat(openedPersonal(null))).toMatchObject({ ok: true })
  expect(await invites.prepareChat(openedPersonal(CHAT))).toMatchObject({ ok: true })
  expect(fetch.mock.calls.filter(([url]) => String(url).includes('/conversations'))).toEqual([])
})
