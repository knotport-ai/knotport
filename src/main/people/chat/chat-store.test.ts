import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import {
  sendMessageBody,
  type ConversationSnapshot,
  type MessageSnapshot,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import { mutateGroupBotOp } from './chat-group-invite-bot-ops'
import { createActiveChatSession } from './chat-session-runner'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { wrapChatStoreAsSession } from './chat-store.test-fixture'
import { chatSyncClient } from './chat-sync-client'

const AVA = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const BEN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')

function makeConversation(
  overrides: {
    latestSeq?: number
    avaDelivered?: number
    avaRead?: number
    avaReadOutbox?: number
    benDelivered?: number
    benRead?: number
  } = {}
): ConversationSnapshot {
  const latest = overrides.latestSeq ?? 0
  return {
    id: CONV_ID,
    kind: 'direct',
    version: 1,
    created_by_account_id: AVA,
    origin: 'native',
    latest_message_sequence: latest,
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
        last_delivered_sequence: overrides.avaDelivered ?? 0,
        last_read_sequence: overrides.avaRead ?? 0,
        read_outbox_sequence: overrides.avaReadOutbox ?? 0,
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
        last_delivered_sequence: overrides.benDelivered ?? 0,
        last_read_sequence: overrides.benRead ?? 0,
        read_outbox_sequence: 0,
        joined_at: '2026-12-07T22:00:00.000000Z',
        left_at: null
      }
    ],
    preferences: {
      conversation_id: CONV_ID,
      account_id: AVA,
      version: 1,
      pinned_at: null,
      marked_unread_at: null,
      muted_until: null
    }
  }
}

function makeServerMessage(
  seq: number,
  sender: AccountId,
  body: string,
  clientIdHex = seq.toString(16).padStart(12, '0')
): MessageSnapshot {
  return {
    id: ServerMessageIdSchema.parse(
      `0193a5e1-1b20-7000-9c01-${seq.toString(16).padStart(12, '0')}`
    ),
    client_message_id: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${clientIdHex}`),
    conversation_id: CONV_ID,
    conversation_sequence: seq,
    sender_account_id: sender,
    kind: 'text',
    body,
    body_format: 'plain',
    reply_to_message_id: null,
    version: 1,
    created_at: new Date(Date.UTC(2026, 11, 7, 22, 0, seq)).toISOString(),
    edited_at: null,
    deleted_at: null
  }
}

const makeBotMember = (
  botId: ReturnType<typeof BotIdSchema.parse>,
  owner: AccountId,
  name: string,
  membershipState: 'active' | 'left'
) => ({
  bot_id: botId,
  owner_account_id: owner,
  invited_by_account_id: owner,
  display_name: name,
  avatar_descriptor: {
    source: 'generated',
    style: 'gaze-3d',
    seed: botId,
    renderer_version: null,
    uploaded_asset: null,
    version: 1
  },
  agent_kind: 'claude',
  access_scope: 'participant_conversations' as const,
  mentionable_by: 'members' as const,
  speaking_mode: 'conversation' as const,
  membership_state: membershipState,
  version: membershipState === 'left' ? 2 : 1,
  host_online: true,
  joined_at: '2026-12-09T04:05:10.000000Z',
  left_at: membershipState === 'left' ? '2026-12-09T04:09:00.000000Z' : null
})

describe('ChatStore persistence and invariants', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('updates only the owned DM bot, persists revocation and rejects stale grants', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-access-'))
    tempDirs.push(dir)
    const path = chatStoreDatabasePath(dir, AVA)
    const store = wrapChatStoreAsSession(await ChatStore.open(AVA, path))
    const botId = BotIdSchema.parse('bot_a')
    const bot = makeBotMember(botId, AVA, 'Planner', 'active')
    const other = makeBotMember(BotIdSchema.parse('bot_b'), AVA, 'Research', 'active')
    const peer = makeBotMember(BotIdSchema.parse('bot_peer'), BEN, 'Peer bot', 'active')
    const privateBot = {
      ...bot,
      bot_id: BotIdSchema.parse('bot_private'),
      access_scope: 'private' as const
    }
    const snapshot = (version: number, mentionable_by: 'owner' | 'members') => ({
      ...makeConversation(),
      version,
      bot_members: [{ ...bot, mentionable_by, version }, other, peer, privateBot]
    })
    const secondId = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445567')
    const secondPeer = AccountIdSchema.parse('acct_other')
    await store.upsertConversation({
      ...snapshot(1, 'members'),
      id: secondId,
      members: makeConversation().members.map((m) =>
        m.account_id === BEN ? { ...m, account_id: secondPeer } : m
      )
    })
    await store.upsertConversation(snapshot(1, 'owner'))
    const emit = vi.fn()
    const cb = { isCurrent: () => true, emit, teardownIfCurrent: vi.fn() }
    const request = vi.fn<typeof fetch>(async (_url, init) => {
      const shared = JSON.parse(String(init?.body)).mentionable_by === 'members'
      const conversation = shared ? snapshot(2, 'members') : snapshot(3, 'owner')
      return Response.json({ conversation, bot_member: conversation.bot_members[0] })
    })
    const client = chatSyncClient(request)
    const session = createActiveChatSession(
      AVA,
      {
        client,
        openStore: () => store,
        withAuth: async (call) => ({
          status: 'ok',
          value: await call({ baseUrl: 'https://example.invalid', accessToken: AVA })
        })
      },
      cb
    )
    const ctx = { session, client, cb, withAuth: session.withAuth, now: Date.now }
    const update = (mentionableBy: 'owner' | 'members', id = botId) =>
      mutateGroupBotOp(ctx, { kind: 'update', conversationId: CONV_ID, botId: id, mentionableBy })
    for (const id of [peer.bot_id, privateBot.bot_id, BotIdSchema.parse('bot_missing')]) {
      expect((await update('members', id)).ok).toBe(false)
    }
    expect(request).not.toHaveBeenCalled()
    for (const permission of ['members', 'owner'] as const) {
      expect((await update(permission)).ok).toBe(true)
      const [url, init] = request.mock.calls.at(-1)!
      expect(String(url)).toBe(
        `https://example.invalid/v2/chat/conversations/${CONV_ID}/bots/${botId}`
      )
      expect(init?.method).toBe('PATCH')
      expect(JSON.parse(String(init?.body))).toEqual({
        mentionable_by: permission,
        client_operation_id: expect.any(String)
      })
      expect(emit).toHaveBeenLastCalledWith([CONV_ID])
      expect(store.getConversationView(CONV_ID)?.botMembers?.[0]).toMatchObject({
        botId,
        mentionableBy: permission
      })
    }
    await store.refreshConversationSnapshots([snapshot(2, 'members')])
    await store.close()
    const reopened = await ChatStore.open(AVA, path)
    expect(reopened.getConversationView(CONV_ID)?.botMembers?.slice(0, 2)).toMatchObject([
      { botId, mentionableBy: 'owner' },
      { botId: other.bot_id, mentionableBy: 'members' }
    ])
    expect(reopened.getConversationView(secondId)?.botMembers?.[0]).toMatchObject({
      botId,
      mentionableBy: 'members'
    })
    reopened.close()
  })

  it('persists conversations, messages, outbox, and cursor across restarts and recovers mid-send crashes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-store-'))
    tempDirs.push(dir)
    const dbPath = chatStoreDatabasePath(dir, AVA)

    const store1 = await ChatStore.open(AVA, dbPath)
    store1.applyBootstrap({
      protocol_version: 2,
      conversations: [makeConversation({ latestSeq: 1, avaDelivered: 1, avaRead: 0 })],
      latest_messages: [makeServerMessage(1, BEN, 'Hello from Ben')],
      next_cursor: 'v2.cursor.1',
      last_stream_seq: 1,
      server_time: '2026-12-07T22:01:00.000000Z'
    })

    const queuedId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-aaaaaaaaaaaa')
    store1.enqueueOutboxMessage({
      conversationId: CONV_ID,
      clientId: queuedId,
      body: 'Reply persisted before crash',
      createdAt: '2026-12-07T22:02:00.000000Z'
    })
    store1.markOutboxSending(queuedId)
    store1.close()

    if (process.platform !== 'win32') {
      expect(statSync(dbPath).mode & 0o777).toBe(0o600)
    }

    const store2 = await ChatStore.open(AVA, dbPath)
    expect(store2.getSyncHead()).toEqual({ cursor: 'v2.cursor.1', streamSeq: 1 })
    const heads = store2.listOutboxHeads()
    expect(heads).toHaveLength(1)
    expect(heads[0]?.clientId).toBe(queuedId)

    const history = store2.readHistoryPage(CONV_ID)
    expect(history?.view.conversation.unreadCount).toBe(1)
    expect(history?.view.messages.map((m) => [m.body, m.state])).toEqual([
      ['Hello from Ben', 'delivered'],
      ['Reply persisted before crash', 'queued']
    ])
    store2.close()
  })

  it('reconciles an unacked local outbox message when its client_message_id arrives via sync and transitions sent -> delivered -> read', () => {
    const store = new ChatStore(AVA, ':memory:')
    store.upsertConversation(makeConversation())

    const metadata = {
      attachments: [
        {
          id: 'shot',
          kind: 'image',
          name: 'shot.png',
          mimeType: 'image/png',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo='
        }
      ]
    }
    const clientHex = 'bbbbbbbbbbbb'
    const clientId = ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${clientHex}`)
    const initial = store.enqueueOutboxMessage({
      conversationId: CONV_ID,
      clientId,
      body: 'Idempotent hello',
      metadata,
      createdAt: '2026-12-07T22:00:01.000000Z'
    })
    expect(initial.state).toBe('queued')
    const heads = store.listOutboxHeads()
    expect(heads).toHaveLength(1)

    const pending = heads[0]!
    const sent = sendMessageBody(pending.clientId, pending.body, null, {
      metadata: pending.metadata
    })
    expect(sent.metadata).toEqual(metadata)
    const createdEvent: SyncEventSnapshot = {
      stream_seq: 1,
      event_id: '0193a5e2-4f10-7000-8123-000000000001',
      protocol_version: 2,
      type: 'message.created',
      critical: true,
      conversation_id: CONV_ID,
      entity_id: '0193a5e1-1b20-7000-9c01-000000000001',
      entity_version: 1,
      occurred_at: '2026-12-07T22:00:01.000000Z',
      payload: {
        message: { ...makeServerMessage(1, AVA, pending.body, clientHex), metadata: sent.metadata },
        conversation: makeConversation({ latestSeq: 1 })
      }
    }
    store.applySyncBatch([createdEvent], 'v2.cursor.1', 1)

    // Outbox entry is reconciled and cleared without duplicating the transcript row.
    expect(store.listOutboxHeads()).toHaveLength(0)
    const synced = store.readHistoryPage(CONV_ID)?.view.messages
    expect(synced).toHaveLength(1)
    expect(synced?.[0]?.state).toBe('sent')
    expect(synced?.[0]?.metadata).toEqual(metadata)

    const recipient = new ChatStore(BEN, ':memory:')
    recipient.applySyncBatch([createdEvent], 'v2.cursor.1', 1)
    expect(recipient.readHistoryPage(CONV_ID)?.view.messages.map((m) => m.metadata)).toEqual([
      metadata
    ])
    recipient.close()

    // Own outgoing messages never increment own unreadCount.
    expect(store.getConversationView(CONV_ID)?.unreadCount).toBe(0)

    // Peer delivery watermark advances -> message becomes `delivered`.
    store.refreshConversationSnapshots([makeConversation({ latestSeq: 1, benDelivered: 1 })])
    expect(store.readHistoryPage(CONV_ID)?.view.messages[0]?.state).toBe('delivered')

    // Author read_outbox event arrives -> message becomes `read`.
    const readEvent: SyncEventSnapshot = {
      stream_seq: 2,
      event_id: '0193a5e2-4f10-7000-8123-000000000002',
      protocol_version: 2,
      type: 'read_cursor.updated',
      critical: false,
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: null,
      occurred_at: '2026-12-07T22:00:05.000000Z',
      payload: {
        cursor: {
          conversation_id: CONV_ID,
          account_id: BEN,
          last_delivered_sequence: 1,
          last_read_sequence: 1
        },
        read_outbox: {
          conversation_id: CONV_ID,
          sequence: 1
        }
      }
    }
    store.applySyncBatch([readEvent], 'v2.cursor.2', 2)
    expect(store.readHistoryPage(CONV_ID)?.view.messages[0]?.state).toBe('read')
    store.close()
  })

  it('removes a message deleted for everyone and pushes a tombstone so open transcripts drop it', () => {
    const store = new ChatStore(AVA, ':memory:')
    store.upsertConversation(makeConversation())
    const created = makeServerMessage(1, BEN, 'Delete me')
    const event = (seq: number, type: string, message: MessageSnapshot): SyncEventSnapshot => ({
      stream_seq: seq,
      event_id: `0193a5e2-4f10-7000-8123-00000000000${seq}`,
      protocol_version: 2,
      type,
      critical: true,
      conversation_id: CONV_ID,
      entity_id: message.id,
      entity_version: message.version,
      occurred_at: message.created_at,
      payload: { message, conversation: makeConversation({ latestSeq: 1 }) }
    })
    store.applySyncBatch([event(1, 'message.created', created)], 'v2.cursor.1', 1)
    expect(store.readHistoryPage(CONV_ID)?.view.messages.map((m) => m.body)).toEqual(['Delete me'])

    const deletedAt = '2026-12-07T22:05:00.000000Z'
    const tombstone = { ...created, body: '', version: 2, deleted_at: deletedAt }
    const outcome = store.applySyncBatch([event(2, 'message.deleted', tombstone)], 'v2.cursor.2', 2)

    expect(store.readHistoryPage(CONV_ID)?.view.messages).toEqual([])
    expect(outcome.touchedConversationIds).toEqual([CONV_ID])
    expect(outcome.appliedMessages).toEqual([
      expect.objectContaining({ clientId: created.client_message_id, deletedAt })
    ])
    store.close()
  })

  it('reads a failed send at its send time, with later server messages below it', () => {
    const store = new ChatStore(AVA, ':memory:')
    store.applyBootstrap({
      protocol_version: 2,
      conversations: [makeConversation({ latestSeq: 2, avaDelivered: 2, avaRead: 2 })],
      latest_messages: [makeServerMessage(1, BEN, 'Msg 1'), makeServerMessage(2, BEN, 'Msg 2')],
      next_cursor: 'v2.c.2',
      last_stream_seq: 2,
      server_time: '2026-12-07T22:00:02.000000Z'
    })
    const unsentId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000f1')
    store.enqueueOutboxMessage({
      conversationId: CONV_ID,
      clientId: unsentId,
      body: '@Research helper find notes',
      createdAt: '2026-12-07T22:00:01.500Z'
    })
    store.markOutboxTerminalFailed(unsentId, 'bot-not-in-group')

    const page = store.readHistoryPage(CONV_ID)?.view
    expect(page?.messages.map((m) => m.body)).toEqual([
      'Msg 1',
      '@Research helper find notes',
      'Msg 2'
    ])
    expect(page?.messages[1]?.state).toBe('failed')
    store.close()
  })

  it('tracks history_floor_seq across backwards history paging and preserves outbox across gap re-bootstrap', () => {
    const store = new ChatStore(AVA, ':memory:')
    store.applyBootstrap({
      protocol_version: 2,
      conversations: [makeConversation({ latestSeq: 4, avaDelivered: 4, avaRead: 4 })],
      latest_messages: [makeServerMessage(4, BEN, 'Msg 4')],
      next_cursor: 'v2.c.4',
      last_stream_seq: 4,
      server_time: '2026-12-07T22:04:00.000000Z'
    })

    const initialRead = store.readHistoryPage(CONV_ID, { limit: 2 })
    expect(initialRead?.needsServerFetch).toBe(true)

    store.applyHistoryPage(
      CONV_ID,
      [makeServerMessage(3, AVA, 'Msg 3'), makeServerMessage(2, BEN, 'Msg 2')],
      true,
      4
    )
    const afterPage1 = store.readHistoryPage(CONV_ID, { limit: 2 })
    expect(afterPage1?.needsServerFetch).toBe(false)
    expect(afterPage1?.view.hasMore).toBe(true)
    expect(afterPage1?.view.nextBeforeSequence).toBe(3)

    store.applyHistoryPage(CONV_ID, [makeServerMessage(1, AVA, 'Msg 1')], false, 2)
    const oldestPage = store.readHistoryPage(CONV_ID, { beforeSequence: 3, limit: 5 })
    expect(oldestPage?.needsServerFetch).toBe(false)
    expect(oldestPage?.view.hasMore).toBe(false)
    expect(oldestPage?.view.messages.map((m) => m.body)).toEqual(['Msg 1', 'Msg 2'])
    store.close()
  })

  it('retains groups when a peer leaves or when closed, and removes only when the viewer leaves', () => {
    const GROUP_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-223344556677')
    const makeGroup = (
      overrides: {
        version?: number
        latestSeq?: number
        benState?: 'active' | 'left' | 'removed'
        closedAt?: string | null
        closedBy?: AccountId | null
      } = {}
    ): ConversationSnapshot => ({
      id: GROUP_ID,
      kind: 'group',
      version: overrides.version ?? 1,
      created_by_account_id: AVA,
      origin: 'native',
      group_title: 'Two Person Group',
      group_avatar_asset: null,
      speaking_mode: 'when_mentioned',
      closed_at: overrides.closedAt ?? null,
      closed_by_account_id: overrides.closedBy ?? null,
      latest_message_sequence: overrides.latestSeq ?? 0,
      created_at: '2026-12-09T04:00:00.000000Z',
      updated_at: '2026-12-09T04:05:00.000000Z',
      members: [
        {
          account_id: AVA,
          display_name: 'Ava',
          avatar_url: null,
          role: 'owner',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: 0,
          last_read_sequence: 0,
          read_outbox_sequence: 0,
          joined_at: '2026-12-09T04:00:00.000000Z',
          left_at: null
        },
        {
          account_id: BEN,
          display_name: 'Ben',
          avatar_url: null,
          role: 'member',
          membership_state: overrides.benState ?? 'active',
          version: overrides.benState && overrides.benState !== 'active' ? 2 : 1,
          last_delivered_sequence: 0,
          last_read_sequence: 0,
          read_outbox_sequence: 0,
          joined_at: '2026-12-09T04:00:00.000000Z',
          left_at:
            overrides.benState && overrides.benState !== 'active' ? '2026-12-09T04:06:00Z' : null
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

    const store = new ChatStore(AVA, ':memory:')
    store.upsertGroupConversation(makeGroup())
    expect(store.listGroups()).toHaveLength(1)

    // 1. Peer leaves -> group stays with 1 active human and event lastMessage + metadata.
    const leftConv = makeGroup({ version: 2, latestSeq: 1, benState: 'left' })
    const leftEvent: SyncEventSnapshot = {
      stream_seq: 1,
      event_id: '0193a5e2-4f10-7000-8123-000000000011',
      protocol_version: 2,
      type: 'message.created',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: '0193a5e1-1b20-7000-9c01-000000000011',
      entity_version: 1,
      occurred_at: '2026-12-09T04:06:00.000000Z',
      payload: {
        message: {
          id: ServerMessageIdSchema.parse('0193a5e1-1b20-7000-9c01-000000000011'),
          client_message_id: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-000000000011'),
          conversation_id: GROUP_ID,
          conversation_sequence: 1,
          sender_account_id: BEN,
          sender_kind: 'system',
          sender_bot_id: null,
          kind: 'event',
          body: 'Ben left the group',
          body_format: 'plain',
          reply_to_message_id: null,
          metadata: {
            event: 'left',
            reason: 'left',
            account_id: BEN,
            actor_account_id: BEN,
            target_display_name: 'Ben'
          },
          version: 1,
          created_at: '2026-12-09T04:06:00.000000Z',
          edited_at: null,
          deleted_at: null
        },
        conversation: leftConv
      }
    }
    const peerLeftSync: SyncEventSnapshot = {
      stream_seq: 2,
      event_id: '0193a5e2-4f10-7000-8123-000000000012',
      protocol_version: 2,
      type: 'membership.left',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: GROUP_ID,
      entity_version: 2,
      occurred_at: '2026-12-09T04:06:00.000000Z',
      payload: {
        conversation_id: GROUP_ID,
        account_id: BEN,
        membership_state: 'left',
        removed_bot_ids: [],
        version: 2
      }
    }
    store.applySyncBatch([leftEvent, peerLeftSync], 'v2.c.2', 2)

    const afterPeerLeft = store.listGroups()
    expect(afterPeerLeft).toHaveLength(1)
    expect(afterPeerLeft[0]?.members.filter((m) => m.membershipState === 'active')).toHaveLength(1)
    expect(afterPeerLeft[0]?.lastMessage?.body).toBe('Ben left the group')
    expect(afterPeerLeft[0]?.lastMessage?.metadata).toMatchObject({
      event: 'left',
      account_id: BEN
    })

    // 2. Group transitions to closed -> group stays with closedAt, closedByAccountId, and closed notice.
    const closedConv = makeGroup({
      version: 3,
      latestSeq: 2,
      benState: 'left',
      closedAt: '2026-12-09T04:07:00.000000Z',
      closedBy: AVA
    })
    const closedEvent: SyncEventSnapshot = {
      stream_seq: 3,
      event_id: '0193a5e2-4f10-7000-8123-000000000013',
      protocol_version: 2,
      type: 'message.created',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: '0193a5e1-1b20-7000-9c01-000000000013',
      entity_version: 1,
      occurred_at: '2026-12-09T04:07:00.000000Z',
      payload: {
        message: {
          id: ServerMessageIdSchema.parse('0193a5e1-1b20-7000-9c01-000000000013'),
          client_message_id: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-000000000013'),
          conversation_id: GROUP_ID,
          conversation_sequence: 2,
          sender_account_id: AVA,
          sender_kind: 'system',
          sender_bot_id: null,
          kind: 'event',
          body: 'Ava closed the group',
          body_format: 'plain',
          reply_to_message_id: null,
          metadata: {
            event: 'closed',
            closed_by_account_id: AVA,
            actor_display_name: 'Ava'
          },
          version: 1,
          created_at: '2026-12-09T04:07:00.000000Z',
          edited_at: null,
          deleted_at: null
        },
        conversation: closedConv
      }
    }
    store.applySyncBatch([closedEvent], 'v2.c.3', 3)

    const afterClose = store.listGroups()
    expect(afterClose).toHaveLength(1)
    expect(afterClose[0]?.closedAt).toBe('2026-12-09T04:07:00.000000Z')
    expect(afterClose[0]?.closedByAccountId).toBe(AVA)
    expect(afterClose[0]?.lastMessage?.body).toBe('Ava closed the group')

    // 3. Only when the viewer themselves leaves is the group dropped locally.
    const selfLeftSync: SyncEventSnapshot = {
      stream_seq: 4,
      event_id: '0193a5e2-4f10-7000-8123-000000000014',
      protocol_version: 2,
      type: 'membership.left',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: GROUP_ID,
      entity_version: 4,
      occurred_at: '2026-12-09T04:08:00.000000Z',
      payload: {
        conversation_id: GROUP_ID,
        account_id: AVA,
        membership_state: 'left',
        removed_bot_ids: [],
        version: 4
      }
    }
    store.applySyncBatch([selfLeftSync], 'v2.c.4', 4)
    expect(store.listGroups()).toHaveLength(0)
    store.close()
  })

  it('marks departed member and their bots inactive on sync and persists device-pending-review failure reasons', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-store-leave-'))
    tempDirs.push(dir)
    const dbPath = chatStoreDatabasePath(dir, BEN)
    const GROUP_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-222233334444')
    const AVA_BOT = BotIdSchema.parse('bot_ava_helper')
    const BEN_BOT = BotIdSchema.parse('bot_ben_helper')

    const initialGroup: ConversationSnapshot = {
      id: GROUP_ID,
      kind: 'group',
      version: 1,
      created_by_account_id: AVA,
      origin: 'native',
      group_title: 'test group',
      speaking_mode: 'when_mentioned',
      latest_message_sequence: 1,
      created_at: '2026-12-09T04:05:10.000000Z',
      updated_at: '2026-12-09T04:05:10.000000Z',
      members: [
        {
          account_id: AVA,
          display_name: 'Sam York',
          avatar_url: null,
          role: 'owner',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: 1,
          last_read_sequence: 1,
          read_outbox_sequence: 0,
          joined_at: '2026-12-09T04:05:10.000000Z',
          left_at: null
        },
        {
          account_id: BEN,
          display_name: 'C UFishAI',
          avatar_url: null,
          role: 'member',
          membership_state: 'active',
          version: 1,
          last_delivered_sequence: 1,
          last_read_sequence: 1,
          read_outbox_sequence: 0,
          joined_at: '2026-12-09T04:05:10.000000Z',
          left_at: null
        }
      ],
      bot_members: [
        makeBotMember(AVA_BOT, AVA, 'Shu Bot', 'active'),
        makeBotMember(BEN_BOT, BEN, 'Ask me anything', 'active')
      ],
      preferences: {
        conversation_id: GROUP_ID,
        account_id: BEN,
        version: 1,
        pinned_at: null,
        marked_unread_at: null,
        muted_until: null
      }
    }

    const afterDepartureGroup: ConversationSnapshot = {
      ...initialGroup,
      version: 2,
      latest_message_sequence: 2,
      updated_at: '2026-12-09T04:09:00.000000Z',
      members: initialGroup.members.map((m) =>
        m.account_id === AVA
          ? { ...m, membership_state: 'left', version: 2, left_at: '2026-12-09T04:09:00.000000Z' }
          : { ...m, role: 'owner', version: 2 }
      ),
      bot_members: [
        makeBotMember(AVA_BOT, AVA, 'Shu Bot', 'left'),
        makeBotMember(BEN_BOT, BEN, 'Ask me anything', 'active')
      ]
    }

    const store = await ChatStore.open(BEN, dbPath)
    store.applyBootstrap({
      protocol_version: 2,
      conversations: [initialGroup],
      latest_messages: [],
      next_cursor: 'v2.c.1',
      last_stream_seq: 1,
      server_time: '2026-12-09T04:06:00.000000Z'
    })

    const leaveMessageEvent: SyncEventSnapshot = {
      stream_seq: 2,
      event_id: '0193a5e2-4f10-7000-8123-000000000021',
      protocol_version: 2,
      type: 'message.created',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: '0193a5e1-1b20-7000-9c01-000000000021',
      entity_version: 1,
      occurred_at: '2026-12-09T04:09:00.000000Z',
      payload: {
        message: {
          id: ServerMessageIdSchema.parse('0193a5e1-1b20-7000-9c01-000000000021'),
          client_message_id: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-000000000021'),
          conversation_id: GROUP_ID,
          conversation_sequence: 2,
          sender_account_id: AVA,
          sender_kind: 'system',
          sender_bot_id: null,
          kind: 'event',
          body: 'Sam York left the group',
          body_format: 'plain',
          reply_to_message_id: null,
          metadata: {
            event: 'left',
            reason: 'left',
            account_id: AVA,
            actor_account_id: AVA,
            actor_display_name: 'Sam York',
            target_display_name: 'Sam York',
            removed_bot_ids: [AVA_BOT]
          },
          version: 1,
          created_at: '2026-12-09T04:09:00.000000Z',
          edited_at: null,
          deleted_at: null
        },
        conversation: afterDepartureGroup
      }
    }
    const convUpdatedEvent: SyncEventSnapshot = {
      stream_seq: 3,
      event_id: '0193a5e2-4f10-7000-8123-000000000022',
      protocol_version: 2,
      type: 'conversation.updated',
      critical: true,
      conversation_id: GROUP_ID,
      entity_id: GROUP_ID,
      entity_version: 2,
      occurred_at: '2026-12-09T04:09:01.000000Z',
      payload: { conversation: afterDepartureGroup }
    }

    const outcome = store.applySyncBatch([leaveMessageEvent, convUpdatedEvent], 'v2.c.3', 3)
    expect(outcome.touchedConversationIds).toContain(GROUP_ID)
    expect(outcome.appliedMessages).toHaveLength(1)
    expect(outcome.appliedMessages?.[0]?.kind).toBe('event')
    expect(outcome.appliedMessages?.[0]?.body).toBe('Sam York left the group')

    const groupView = store.getGroupView(GROUP_ID)
    expect(groupView?.members.find((m) => m.accountId === AVA)?.membershipState).toBe('left')
    expect(groupView?.members.find((m) => m.accountId === BEN)?.membershipState).toBe('active')
    expect(groupView?.botMembers.find((b) => b.botId === AVA_BOT)?.membershipState).toBe('left')
    expect(groupView?.botMembers.find((b) => b.botId === BEN_BOT)?.membershipState).toBe('active')

    // Verify failure reason round-trip in SQLite for device-pending-review and forbidden.
    const failedPendingId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-bbbbbbbbbbb1')
    const failedForbiddenId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-bbbbbbbbbbb2')
    store.enqueueOutboxMessage({
      conversationId: GROUP_ID,
      clientId: failedPendingId,
      body: '@Ask me anything hi',
      createdAt: '2026-12-09T04:10:00.000000Z'
    })
    store.markOutboxTerminalFailed(failedPendingId, 'device-pending-review')
    store.enqueueOutboxMessage({
      conversationId: GROUP_ID,
      clientId: failedForbiddenId,
      body: 'forbidden test',
      createdAt: '2026-12-09T04:10:01.000000Z'
    })
    store.markOutboxTerminalFailed(failedForbiddenId, 'forbidden')
    store.close()

    const reopened = await ChatStore.open(BEN, dbPath)
    const page = reopened.readGroupHistoryPage(GROUP_ID)
    expect(page?.view.messages.find((m) => m.clientId === failedPendingId)?.failureReason).toBe(
      'device-pending-review'
    )
    expect(page?.view.messages.find((m) => m.clientId === failedForbiddenId)?.failureReason).toBe(
      'forbidden'
    )
    reopened.close()
  })
})
