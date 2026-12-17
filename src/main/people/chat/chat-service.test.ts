import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import WebSocket from 'ws'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupBotMemberView
} from '../../../shared/conversations/chat-view'
import {
  CHAT_ACCOUNT_DELETED_CLOSE_CODE,
  type ConversationSnapshot,
  type MessageSnapshot,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import type { ChatRealtimeSocketLike } from './chat-realtime'
import { ChatService } from './chat-service'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import { ChatStoreWorkerClient } from './chat-store-worker-client'
import { chatSyncClient } from './chat-sync-client'
import {
  closeAllChatWorkerStores,
  handleChatStoreWorkerRequest
} from './people-chat-store-worker-entry'

const AVA = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const BEN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')

class FakeRealtimeSocket extends EventEmitter implements ChatRealtimeSocketLike {
  readyState: WebSocket['readyState'] = WebSocket.CONNECTING
  readonly sentFrames: unknown[] = []

  open(): void {
    this.readyState = WebSocket.OPEN
    this.emit('open')
  }

  send(data: string): void {
    const parsed: unknown = JSON.parse(data)
    this.sentFrames.push(parsed)
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) {
      if (parsed.type === 'connect') {
        queueMicrotask(() => {
          if (this.readyState === WebSocket.OPEN) {
            this.serverFrame({
              type: 'hello',
              connection_id: '0193a5e3-0011-7000-9abc-0123456789ab',
              protocol_version: 2,
              heartbeat_interval_ms: 30_000,
              max_frame_bytes: 524_288
            })
          }
        })
      } else if (parsed.type === 'heartbeat') {
        queueMicrotask(() => {
          if (this.readyState === WebSocket.OPEN) {
            this.serverFrame({
              type: 'heartbeat_ack',
              server_time: '2026-12-07T22:05:00.000000Z'
            })
          }
        })
      }
    }
  }

  serverFrame(frame: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(frame)))
  }

  close(code = 1000): void {
    if (this.readyState === WebSocket.CLOSED) {
      return
    }
    this.readyState = WebSocket.CLOSED
    this.emit('close', code, Buffer.alloc(0))
  }

  terminate(): void {
    this.close(1006)
  }
}

class FakeChatCloud {
  private seq = 0
  private streamSeqByAcct = new Map<string, number>()
  private eventsByAcct = new Map<string, SyncEventSnapshot[]>()
  private messages: MessageSnapshot[] = []
  private cursors = new Map<string, { delivered: number; read: number; readOutbox: number }>([
    [AVA, { delivered: 0, read: 0, readOutbox: 0 }],
    [BEN, { delivered: 0, read: 0, readOutbox: 0 }]
  ])
  private hasConversation = false
  expireNextSync = false
  readonly sockets = new Map<string, FakeRealtimeSocket>()

  private snapshotFor(viewer: AccountId): ConversationSnapshot {
    const ava = this.cursors.get(AVA)!
    const ben = this.cursors.get(BEN)!
    return {
      id: CONV_ID,
      kind: 'direct',
      version: 1 + this.seq,
      created_by_account_id: AVA,
      origin: 'native',
      latest_message_sequence: this.seq,
      created_at: '2026-12-07T22:00:00.000000Z',
      updated_at: '2026-12-07T22:05:00.000000Z',
      members: [
        {
          account_id: AVA,
          display_name: 'Ava',
          avatar_url: null,
          role: 'member',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: ava.delivered,
          last_read_sequence: ava.read,
          read_outbox_sequence: ava.readOutbox,
          joined_at: '2026-12-07T22:00:00.000000Z',
          left_at: null
        },
        {
          account_id: BEN,
          display_name: 'Ben',
          avatar_url: null,
          role: 'member',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: ben.delivered,
          last_read_sequence: ben.read,
          read_outbox_sequence: ben.readOutbox,
          joined_at: '2026-12-07T22:00:00.000000Z',
          left_at: null
        }
      ],
      preferences: {
        conversation_id: CONV_ID,
        account_id: viewer,
        version: 1,
        pinned_at: null,
        marked_unread_at: null,
        muted_until: null
      }
    }
  }

  private appendEvent(target: AccountId, type: string, payload: Record<string, unknown>): void {
    const next = (this.streamSeqByAcct.get(target) ?? 0) + 1
    this.streamSeqByAcct.set(target, next)
    const event: SyncEventSnapshot = {
      stream_seq: next,
      event_id: `0193a5e2-4f10-7000-8123-${next.toString(16).padStart(12, '0')}`,
      protocol_version: 2,
      type,
      critical: type === 'message.created' || type === 'conversation.created',
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: 1,
      occurred_at: '2026-12-07T22:05:00.000000Z',
      payload
    }
    const list = this.eventsByAcct.get(target) ?? []
    list.push(event)
    this.eventsByAcct.set(target, list)

    const sock = this.sockets.get(target)
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.serverFrame({
        type: 'event',
        stream_seq: next,
        cursor: `cursor:${target}:${next}`,
        event
      })
    }
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const caller = AccountIdSchema.parse(
      String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '')
    )
    const body = init?.body
      ? z.record(z.string(), z.unknown()).parse(JSON.parse(String(init.body)))
      : {}
    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'content-type': 'application/json' }
      })

    if (url.pathname === '/v2/chat/conversations' && method === 'POST') {
      this.hasConversation = true
      return json(201, { conversation: this.snapshotFor(caller) })
    }
    if (url.pathname === '/v2/chat/conversations' && method === 'GET') {
      const head = this.streamSeqByAcct.get(caller) ?? 0
      const latest = this.messages.at(-1)
      return json(200, {
        protocol_version: 2,
        conversations: this.hasConversation ? [this.snapshotFor(caller)] : [],
        latest_messages: this.hasConversation && latest ? [latest] : [],
        next_cursor: `cursor:${caller}:${head}`,
        last_stream_seq: head,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/messages` && method === 'POST') {
      const clientMsgId = ClientMessageIdSchema.parse(String(body.client_message_id))
      const existing = this.messages.find((m) => m.client_message_id === clientMsgId)
      if (existing) {
        return json(200, { message: existing })
      }
      this.hasConversation = true
      this.seq += 1
      const msg: MessageSnapshot = {
        id: ServerMessageIdSchema.parse(
          `0193a5e1-1b20-7000-9c01-${this.seq.toString(16).padStart(12, '0')}`
        ),
        client_message_id: clientMsgId,
        conversation_id: CONV_ID,
        conversation_sequence: this.seq,
        sender_account_id: caller,
        kind: 'text',
        body: String(body.body),
        body_format: 'plain',
        reply_to_message_id: null,
        version: 1,
        created_at: new Date(Date.UTC(2026, 11, 7, 22, 0, this.seq)).toISOString(),
        edited_at: null,
        deleted_at: null
      }
      this.messages.push(msg)
      for (const member of [AVA, BEN]) {
        this.appendEvent(member, 'message.created', {
          message: msg,
          conversation: this.snapshotFor(member)
        })
      }
      return json(201, { message: msg })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/messages` && method === 'GET') {
      const before = Number(url.searchParams.get('before_sequence') ?? Number.MAX_SAFE_INTEGER)
      const limit = Number(url.searchParams.get('limit') ?? 50)
      const filtered = this.messages.filter((m) => m.conversation_sequence < before).toReversed()
      const slice = filtered.slice(0, limit)
      const hasMore = filtered.length > limit
      return json(200, {
        messages: slice,
        next_before_sequence: hasMore ? (slice.at(-1)?.conversation_sequence ?? null) : null,
        has_more: hasMore
      })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/delivered` && method === 'POST') {
      const c = this.cursors.get(caller)!
      c.delivered = Math.max(c.delivered, Number(body.sequence))
      const cursor = {
        conversation_id: CONV_ID,
        account_id: caller,
        last_delivered_sequence: c.delivered,
        last_read_sequence: c.read
      }
      this.appendEvent(caller, 'delivery_cursor.updated', { cursor })
      return json(200, { cursor })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/read` && method === 'POST') {
      const c = this.cursors.get(caller)!
      const seq = Number(body.sequence)
      const prevRead = c.read
      c.delivered = Math.max(c.delivered, seq)
      c.read = Math.max(c.read, seq)
      const cursor = {
        conversation_id: CONV_ID,
        account_id: caller,
        last_delivered_sequence: c.delivered,
        last_read_sequence: c.read
      }
      this.appendEvent(caller, 'read_cursor.updated', { cursor })
      const peer = caller === AVA ? BEN : AVA
      const peerMax = this.messages
        .filter(
          (m) =>
            m.sender_account_id === peer &&
            m.conversation_sequence > prevRead &&
            m.conversation_sequence <= c.read
        )
        .reduce((max, m) => Math.max(max, m.conversation_sequence), 0)
      if (peerMax > 0) {
        const peerCursors = this.cursors.get(peer)!
        if (peerMax > peerCursors.readOutbox) {
          peerCursors.readOutbox = peerMax
          this.appendEvent(peer, 'read_cursor.updated', {
            cursor,
            read_outbox: { conversation_id: CONV_ID, sequence: peerMax }
          })
        }
      }
      return json(200, { cursor })
    }
    if (url.pathname === '/v2/chat/sync' && method === 'GET') {
      if (this.expireNextSync) {
        this.expireNextSync = false
        return json(409, {
          error: { code: 'SYNC_CURSOR_EXPIRED', details: { bootstrap_required: true } }
        })
      }
      const rawCursor = url.searchParams.get('cursor') ?? `cursor:${caller}:0`
      const after = Number(rawCursor.split(':')[2] ?? 0)
      const events = (this.eventsByAcct.get(caller) ?? []).filter((e) => e.stream_seq > after)
      const last = events.at(-1)?.stream_seq ?? after
      return json(200, {
        protocol_version: 2,
        events,
        next_cursor: `cursor:${caller}:${last}`,
        last_stream_seq: last,
        has_more: false,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    if (url.pathname === '/v2/chat/realtime/ticket' && method === 'POST') {
      return json(201, {
        ticket: `rt_${caller}`,
        device_id: `dev_${caller}`,
        expires_at: '2026-12-07T22:06:00.000000Z'
      })
    }
    return json(404, { error: { code: 'CHAT_ENTITY_NOT_FOUND' } })
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  await vi.waitFor(() => expect(predicate()).toBe(true), { timeout: 2_000, interval: 10 })
}

describe('ChatService end-to-end orchestration', () => {
  const closers: (() => void)[] = []

  afterEach(() => {
    for (const close of closers.splice(0)) {
      close()
    }
    closeAllChatWorkerStores()
  })

  it('refuses directory refresh for an absent or different account', async () => {
    const refreshBotDirectory = vi.fn(async () => {})
    const service = new ChatService({
      client: chatSyncClient(new FakeChatCloud().fetch),
      account: () => AVA,
      withAuth: async () => ({ status: 'off' }),
      openStore: (account) => inProcessChatStoreSession(account),
      onChanged: () => {},
      refreshBotDirectory
    })
    closers.push(() => service.close())
    expect(await service.refreshBotDirectory(AVA, false)).toBe(false)
    service.accountChanged()
    expect(await service.refreshBotDirectory(BEN, true)).toBe(false)
    expect(refreshBotDirectory).not.toHaveBeenCalled()
    expect(await service.refreshBotDirectory(AVA, true)).toBe(true)
    expect(refreshBotDirectory).toHaveBeenCalledWith(true)
  })

  it('delivers realtime messages, advances monotonic delivered and read receipts, recovers expired cursors, and handles 4410 account deletion', async () => {
    const cloud = new FakeChatCloud()
    const client = chatSyncClient(cloud.fetch)
    const workerClient = new ChatStoreWorkerClient(
      inProcessWorker(handleChatStoreWorkerRequest).factory
    )
    closers.push(() => workerClient.dispose())

    let deletedNotified = false
    const makeService = (who: AccountId) => {
      let active: string | null = who
      const service = new ChatService({
        client,
        account: () => active,
        withAuth: async (call) =>
          active
            ? {
                status: 'ok',
                value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: active })
              }
            : { status: 'off' },
        openStore: (acct) => workerClient.open(acct, ':memory:'),
        onChanged: () => {},
        onAccountDeleted: () => {
          deletedNotified = true
          active = null
        },
        socketFactory: (wsUrl) => {
          const ticket = new URL(wsUrl).searchParams.get('ticket') ?? ''
          const acct = ticket.replace('rt_', '')
          const sock = new FakeRealtimeSocket()
          cloud.sockets.set(acct, sock)
          queueMicrotask(() => sock.open())
          return sock
        },
        pollMs: 60_000
      })
      service.accountChanged()
      closers.push(() => service.close())
      return service
    }

    const ava = makeService(AVA)
    const ben = makeService(BEN)

    await waitFor(() => {
      const a = ava.snapshot()
      const b = ben.snapshot()
      return (
        a.status === 'ready' && a.realtimeConnected && b.status === 'ready' && b.realtimeConnected
      )
    })

    const opened = await ava.open(BEN)
    expect(opened.ok).toBe(true)
    await expect(ben.open(AVA)).resolves.toMatchObject({ ok: true, value: { id: CONV_ID } })
    await expect(
      ben.send({
        expectedAccountId: AVA,
        conversationId: CONV_ID,
        clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-123456789aaa'),
        text: 'Message queued under the outgoing identity'
      })
    ).resolves.toEqual({ ok: false, error: { kind: 'off' } })

    const msgClientId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-123456789abc')
    const sent = await ava.send({
      expectedAccountId: AVA,
      conversationId: CONV_ID,
      clientId: msgClientId,
      text: 'Hey Ben, Phase 3b is live!'
    })
    expect(sent.ok).toBe(true)

    // Ben receives via realtime WebSocket, shows unreadCount = 1, and auto-acks delivered.
    await waitFor(() => {
      const bSnap = ben.snapshot()
      return bSnap.status === 'ready' && bSnap.conversationsByPeer[AVA]?.unreadCount === 1
    })

    const benHistory = await ben.history(CONV_ID)
    expect(benHistory.ok && benHistory.value.messages[0]?.body).toBe('Hey Ben, Phase 3b is live!')

    // Ben focuses and marks read -> Ben's unreadCount clears to 0 and Ava flips to `read` via WS `read_outbox`.
    await ben.markRead(CONV_ID, 1)
    await waitFor(() => {
      const bSnap = ben.snapshot()
      return bSnap.status === 'ready' && bSnap.conversationsByPeer[AVA]?.unreadCount === 0
    })
    await waitFor(() => {
      const aSnap = ava.snapshot()
      return (
        aSnap.status === 'ready' && aSnap.conversationsByPeer[BEN]?.lastMessage?.state === 'read'
      )
    })

    const avaHistory = await ava.history(CONV_ID)
    expect(avaHistory.ok && avaHistory.value.messages[0]?.state).toBe('read')

    // Expired cursor recovery via automatic re-bootstrap.
    cloud.expireNextSync = true
    await ava.syncNow()
    const postRecovery = await ava.history(CONV_ID)
    expect(postRecovery.ok && postRecovery.value.messages[0]?.body).toBe(
      'Hey Ben, Phase 3b is live!'
    )

    // WebSocket close code 4410 tears down session and invokes onAccountDeleted.
    cloud.sockets.get(AVA)?.close(CHAT_ACCOUNT_DELETED_CLOSE_CODE)
    await waitFor(() => deletedNotified && ava.snapshot().status === 'off')
  })

  it('returns local SQLite group history and delegations immediately without blocking on slow network sync', async () => {
    const GROUP_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-998877665544')
    const makeGroupSnapshot = (latestSeq: number): ConversationSnapshot => ({
      id: GROUP_ID,
      kind: 'group',
      group_title: 'Instant Group',
      speaking_mode: 'when_mentioned',
      version: 1 + latestSeq,
      created_by_account_id: AVA,
      origin: 'native',
      latest_message_sequence: latestSeq,
      created_at: '2026-12-07T22:00:00.000000Z',
      updated_at: '2026-12-07T22:05:00.000000Z',
      members: [
        {
          account_id: AVA,
          display_name: 'Ava',
          avatar_url: null,
          role: 'owner',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: latestSeq,
          last_read_sequence: latestSeq,
          read_outbox_sequence: latestSeq,
          joined_at: '2026-12-07T22:00:00.000000Z',
          left_at: null
        },
        {
          account_id: BEN,
          display_name: 'Ben',
          avatar_url: null,
          role: 'member',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: latestSeq,
          last_read_sequence: latestSeq,
          read_outbox_sequence: latestSeq,
          joined_at: '2026-12-07T22:00:00.000000Z',
          left_at: null
        }
      ],
      bot_members: [],
      preferences: {
        conversation_id: GROUP_ID,
        account_id: AVA,
        version: 1,
        pinned_at: null,
        marked_unread_at: null,
        muted_until: null
      }
    })
    const makeMsg = (seq: number, body: string): MessageSnapshot => ({
      id: ServerMessageIdSchema.parse(
        `0193a5e1-1b20-7000-9c02-${seq.toString(16).padStart(12, '0')}`
      ),
      client_message_id: ClientMessageIdSchema.parse(
        `550e8400-e29b-41d4-a716-${seq.toString(16).padStart(12, '0')}`
      ),
      conversation_id: GROUP_ID,
      conversation_sequence: seq,
      sender_account_id: BEN,
      kind: 'text',
      body,
      body_format: 'plain',
      reply_to_message_id: null,
      version: 1,
      created_at: new Date(Date.UTC(2026, 11, 7, 22, 0, seq)).toISOString(),
      edited_at: null,
      deleted_at: null
    })
    const msg1 = makeMsg(1, 'Earlier message 1')
    const msg2 = makeMsg(2, 'Earlier message 2')
    const msg3 = makeMsg(3, 'Latest cached message 3')

    let resolveSlowHistory!: () => void
    const slowHistoryGate = new Promise<void>((res) => {
      resolveSlowHistory = res
    })
    let resolveSlowDelegations!: () => void
    const slowDelegationsGate = new Promise<void>((res) => {
      resolveSlowDelegations = res
    })
    let historyFetchCount = 0
    let delegationsFetchCount = 0

    const json = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })

    const client = chatSyncClient(async (input) => {
      const url = new URL(String(input))
      if (url.pathname === '/v2/chat/conversations') {
        // Bootstrap seeds only latest message #3 so historyFloorSeq = 3 (> 1, needsServerFetch = true).
        return json({
          protocol_version: 2,
          conversations: [makeGroupSnapshot(3)],
          latest_messages: [msg3],
          next_cursor: `cursor:${AVA}:3`,
          last_stream_seq: 3,
          server_time: '2026-12-07T22:05:00.000000Z'
        })
      }
      if (url.pathname === `/v2/chat/conversations/${GROUP_ID}/messages`) {
        historyFetchCount += 1
        await slowHistoryGate
        return json({
          messages: [msg2, msg1],
          next_before_sequence: null,
          has_more: false
        })
      }
      if (url.pathname === `/v2/chat/conversations/${GROUP_ID}/delegations`) {
        delegationsFetchCount += 1
        await slowDelegationsGate
        return json({ delegations: [] })
      }
      if (url.pathname === '/v2/chat/sync') {
        return json({
          protocol_version: 2,
          events: [],
          next_cursor: `cursor:${AVA}:3`,
          last_stream_seq: 3,
          has_more: false,
          server_time: '2026-12-07T22:05:00.000000Z'
        })
      }
      if (url.pathname === '/v2/chat/realtime/ticket') {
        return json({
          ticket: 'rt_ava',
          device_id: 'dev_ava',
          expires_at: '2026-12-07T22:06:00.000000Z'
        })
      }
      return new Response(null, { status: 404 })
    })

    const workerClient = new ChatStoreWorkerClient(
      inProcessWorker(handleChatStoreWorkerRequest).factory
    )
    closers.push(() => workerClient.dispose())

    const emittedGroupIds: string[] = []
    const service = new ChatService({
      client,
      account: () => AVA,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: AVA })
      }),
      openStore: (acct) => workerClient.open(acct, ':memory:'),
      onChanged: (event) => {
        if (event.touchedConversationIds.includes(GROUP_ID)) {
          emittedGroupIds.push(GROUP_ID)
        }
      },
      socketFactory: () => {
        const sock = new FakeRealtimeSocket()
        queueMicrotask(() => sock.open())
        return sock
      },
      pollMs: 60_000
    })
    closers.push(() => service.close())
    service.accountChanged()

    await waitFor(() => {
      const snap = service.snapshot()
      return snap.status === 'ready' && (snap.groups ?? []).some((g) => g.id === GROUP_ID)
    })

    const emitsBeforeOpen = emittedGroupIds.length

    // Both groupHistory and delegations.list must return immediately while network gates are locked.
    const [initialHistory, initialDelegations] = await Promise.all([
      service.groups.groupHistory(GROUP_ID),
      service.delegations.list({ conversationId: GROUP_ID, state: 'all', limit: 200 })
    ])
    expect(initialHistory.ok).toBe(true)
    if (initialHistory.ok) {
      expect(initialHistory.value.messages.map((m) => m.body)).toEqual(['Latest cached message 3'])
    }
    expect(initialDelegations).toEqual({ ok: true, value: [] })

    // Duplicate open while backfill is still in flight must deduplicate the background fetch.
    const secondHistory = await service.groups.groupHistory(GROUP_ID)
    expect(secondHistory.ok).toBe(true)
    await waitFor(() => historyFetchCount === 1 && delegationsFetchCount === 1)

    // Unchanged empty delegation response must NOT trigger CHAT_CHANGED (no feedback loop).
    resolveSlowDelegations()
    await new Promise((res) => setTimeout(res, 25))
    expect(emittedGroupIds.length).toBe(emitsBeforeOpen)

    // Resolving background history backfill persists older messages and emits a group update.
    resolveSlowHistory()
    await waitFor(() => emittedGroupIds.length > emitsBeforeOpen)

    const hydratedHistory = await service.groups.groupHistory(GROUP_ID)
    expect(hydratedHistory.ok).toBe(true)
    if (hydratedHistory.ok) {
      expect(hydratedHistory.value.messages.map((m) => m.body)).toEqual([
        'Earlier message 1',
        'Earlier message 2',
        'Latest cached message 3'
      ])
    }
    expect(historyFetchCount).toBe(1)
  })

  it('reconciles offline Bots, hostOnline disconnects, inactive Bots, and stale runs on bootstrap in ChatServiceAgentRunBridge', () => {
    const bridge = new ChatServiceAgentRunBridge(() => null)
    const botId = BotIdSchema.parse('bot-ask-anything')
    const triggerMsgId = ServerMessageIdSchema.parse('0193a5e1-1b20-7000-9c01-000000000099')
    const makeBotMember = (
      hostOnline: boolean,
      membershipState: GroupBotMemberView['membershipState'] = 'active'
    ): GroupBotMemberView => ({
      kind: 'bot',
      botId,
      ownerAccountId: BEN,
      invitedByAccountId: BEN,
      displayName: 'Ask me anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'ask-me-anything',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'when_mentioned',
      membershipState,
      hostOnline,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    })

    // 1. Queued run for an offline Bot projects as `offline` (not `queued` or `working`).
    bridge.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: '0193a5e1-1b20-7000-9c01-000000000101',
        conversation_id: CONV_ID,
        trigger_message_id: triggerMsgId,
        delegation_id: null,
        bot_id: botId,
        owner_account_id: BEN,
        requester_account_id: AVA,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T18:00:00Z'
      }
    })
    const offlineSnap = bridge.snapshotActiveRuns(new Map([[CONV_ID, [makeBotMember(false)]]]))
    expect(offlineSnap[CONV_ID]).toEqual([
      expect.objectContaining({
        runId: '0193a5e1-1b20-7000-9c01-000000000101',
        state: 'offline',
        stepLabel: null
      })
    ])

    // 2. Host comes online and claims/works; subsequent hostOnline true -> false disconnect downgrades to offline.
    bridge.reconcileConversations([{ id: CONV_ID, botMembers: [makeBotMember(true)] }])
    bridge.dispatchAgentRunEvent({
      kind: 'agent_run.progress',
      progress: {
        run_id: '0193a5e1-1b20-7000-9c01-000000000101',
        conversation_id: CONV_ID,
        bot_id: botId,
        owner_account_id: BEN,
        trigger_message_id: triggerMsgId,
        delegation_id: null,
        state: 'working',
        started_at: '2026-12-08T18:00:02Z',
        step_label: 'Thinking',
        lease_expires_at: null
      }
    })
    expect(bridge.snapshotActiveRuns()[CONV_ID]?.[0]).toMatchObject({
      state: 'working',
      stepLabel: 'Thinking'
    })

    const disconnectedChanged = bridge.reconcileConversations([
      { id: CONV_ID, botMembers: [makeBotMember(false)] }
    ])
    expect(disconnectedChanged).toEqual([CONV_ID])
    expect(bridge.snapshotActiveRuns()[CONV_ID]?.[0]).toMatchObject({
      state: 'offline',
      stepLabel: null
    })

    // 3. Removing a Bot drops its active runs cleanly.
    const removedChanged = bridge.reconcileConversations([
      { id: CONV_ID, botMembers: [makeBotMember(false, 'removed')] }
    ])
    expect(removedChanged).toEqual([CONV_ID])
    expect(bridge.snapshotActiveRuns()[CONV_ID]).toBeUndefined()

    // 4. Bootstrap drops stale remote runs so a missed terminal event cannot stay stuck as working.
    bridge.dispatchAgentRunEvent({
      kind: 'agent_run.progress',
      progress: {
        run_id: '0193a5e1-1b20-7000-9c01-000000000102',
        conversation_id: CONV_ID,
        bot_id: botId,
        owner_account_id: BEN,
        trigger_message_id: triggerMsgId,
        delegation_id: null,
        state: 'working',
        started_at: '2026-12-08T18:01:00Z',
        step_label: 'Running',
        lease_expires_at: null
      }
    })
    expect(bridge.snapshotActiveRuns()[CONV_ID]).toHaveLength(1)
    bridge.reconcileConversations([{ id: CONV_ID, botMembers: [makeBotMember(true)] }], {
      isBootstrap: true
    })
    expect(bridge.snapshotActiveRuns()[CONV_ID]).toBeUndefined()
  })
})
