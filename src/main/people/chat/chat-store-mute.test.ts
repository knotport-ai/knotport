import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runChatSyncCycle } from './chat-session-sync'
import { createActiveChatSession, type ChatSessionRunnerCallbacks } from './chat-session-runner'
import { chatSyncClient, type ChatSyncClient } from './chat-sync-client'
import { makeSyncEvent } from './chat-store-test-fixtures'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { unreadMessageLabel } from '../../../shared/notifications/unread-messages'
import { expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import {
  CHAT_PROTOCOL_VERSION,
  MessageSnapshotWire,
  type ConversationSnapshot
} from '../../../shared/conversations/chat-wire'
import { ChatStore } from './chat-store'
import { DEFAULT_HISTORY_PAGE_LIMIT } from './chat-store-ops'
import type { WithSyncAuth } from '../people-service'

const withAuth: WithSyncAuth = async (call) => ({
  status: 'ok',
  value: await call({ baseUrl: 'https://chat.invalid', accessToken: 'fixture' })
})

const AVA = AccountIdSchema.parse('acct_fixture_self')
const BEN = AccountIdSchema.parse('acct_fixture_peer')
const CONV_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')
function makeConversation(): ConversationSnapshot {
  const now = '2026-12-16T12:00:00Z'
  return {
    id: CONV_ID,
    kind: 'direct',
    version: 1,
    created_by_account_id: AVA,
    origin: 'native',
    latest_message_sequence: 0,
    created_at: now,
    updated_at: now,
    members: [AVA, BEN].map((account_id) => ({
      account_id,
      display_name: 'Viewer',
      avatar_url: null,
      role: 'member',
      membership_state: 'active',
      version: 1,
      last_delivered_sequence: 0,
      last_read_sequence: 0,
      read_outbox_sequence: 0,
      joined_at: now,
      left_at: null
    })),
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

it('keeps the newest mute preference through replay and clears it on unmute', () => {
  const store = new ChatStore(AVA, ':memory:')
  try {
    const initial = makeConversation()
    const mutedUntil = '2030-01-02T00:00:00Z'
    store.upsertConversation({
      ...initial,
      preferences: { ...initial.preferences, version: 2, muted_until: mutedUntil }
    })
    store.upsertConversation(initial)
    expect(store.getConversationView(CONV_ID)?.mutedUntil).toBe(mutedUntil)
    store.upsertConversation({ ...initial, preferences: { ...initial.preferences, version: 3 } })
    expect(store.getConversationView(CONV_ID)?.mutedUntil).toBeUndefined()
  } finally {
    store.close()
  }
})

it('takes a mute or a mark as unread from another device, and never an older or foreign one', () => {
  const store = new ChatStore(AVA, ':memory:')
  const preferences = makeConversation().preferences
  let stream = 0
  const receive = (change: Partial<typeof preferences>) =>
    store.applySyncBatch(
      [
        makeSyncEvent(++stream, 'conversation.preferences_updated', {
          preferences: { ...preferences, ...change }
        })
      ],
      `cursor-${stream}`,
      stream
    ).touchedConversationIds
  const view = () => store.getConversationView(CONV_ID)
  try {
    store.upsertConversation(makeConversation())
    const mutedUntil = '9999-12-31T23:59:59Z'
    expect(receive({ version: 3, muted_until: mutedUntil })).toEqual([CONV_ID])
    expect(view()?.mutedUntil).toBe(mutedUntil)
    expect(receive({ version: 2 })).toEqual([])
    expect(receive({ version: 9, account_id: BEN })).toEqual([])
    expect(view()?.mutedUntil).toBe(mutedUntil)
    receive({ version: 4, marked_unread_at: preferences.muted_until ?? '2026-12-16T12:00:00Z' })
    expect(view()).toMatchObject({ unreadCount: 1 })
    expect(view()?.mutedUntil).toBeUndefined()
    // Nothing newer to read, so only the mark goes, and the caller hears that it did.
    expect(store.advanceLocalReadSequence(CONV_ID, 0)).toMatchObject({
      moved: true,
      clearedMark: true
    })
    expect(view()?.unreadCount).toBe(0)
    expect(store.advanceLocalReadSequence(CONV_ID, 0).moved).toBe(false)
  } finally {
    store.close()
  }
})

it.each([
  ['direct', 105, false],
  ['group', 105, false],
  ['direct', 105, true],
  ['group', 105, true],
  ['direct', 1051, false]
] as const)('backfills %s with %i messages, interrupted = %s', async (kind, total, interrupt) => {
  const dir = await mkdtemp(join(tmpdir(), 'unread-reconnect-'))
  const db = join(dir, 'chat.sqlite')
  let store = inProcessChatStoreSession(AVA, db)
  const conversation = { ...makeConversation(), kind, latest_message_sequence: total }
  const messages = Array.from({ length: total }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0')
    return MessageSnapshotWire.parse({
      id: `0193a5e1-1b20-7000-9c01-${suffix}`,
      client_message_id: `550e8400-e29b-41d4-a716-${suffix}`,
      conversation_id: CONV_ID,
      conversation_sequence: index + 1,
      sender_account_id: BEN,
      kind: 'text',
      body: 'Welcome',
      body_format: 'plain',
      reply_to_message_id: null,
      version: 1,
      created_at: conversation.created_at,
      edited_at: null,
      deleted_at: null
    })
  })
  let interrupted = false
  const pages = vi.fn<ChatSyncClient['listMessages']>(
    async (_auth, { beforeSequence = null, limit = DEFAULT_HISTORY_PAGE_LIMIT }) => {
      if (interrupt && !interrupted && beforeSequence !== null) {
        interrupted = true
        throw new Error('Connection interrupted')
      }
      const end = (beforeSequence ?? total + 1) - 1
      const start = Math.max(0, end - limit)
      return {
        messages: messages.slice(start, end),
        has_more: start > 0,
        next_before_sequence: start ? start + 1 : null
      }
    }
  )
  const client: ChatSyncClient = {
    ...chatSyncClient(vi.fn()),
    listConversations: async () => ({
      protocol_version: CHAT_PROTOCOL_VERSION,
      server_time: conversation.created_at,
      conversations: [conversation],
      latest_messages: messages.slice(-1),
      next_cursor: 'cursor',
      last_stream_seq: total
    }),
    sync: async () => ({
      protocol_version: CHAT_PROTOCOL_VERSION,
      server_time: conversation.created_at,
      events: [],
      next_cursor: 'cursor2',
      last_stream_seq: total,
      has_more: false
    }),
    listMessages: pages
  }
  const callbacks: ChatSessionRunnerCallbacks = {
    isCurrent: () => true,
    emit: vi.fn(),
    teardownIfCurrent: vi.fn()
  }
  const sync = async (bootstrap: boolean) => {
    const session = createActiveChatSession(
      AVA,
      { client, withAuth, openStore: () => store },
      callbacks
    )
    session.hydratedFromStore = bootstrap
    vi.spyOn(session.realtime, 'start').mockImplementation(() => {})
    vi.spyOn(session.receipts, 'flush').mockImplementation(() => {})
    vi.spyOn(session.outbox, 'wake').mockImplementation(() => {})
    await runChatSyncCycle(session, client, withAuth, callbacks, bootstrap)
  }
  const count = () =>
    (store.getConversationView(CONV_ID) ?? store.getGroupView(CONV_ID))?.unreadCount
  try {
    await sync(true)
    if (interrupt) {
      // What has not come yet is unread as well, so the number never starts low.
      expect(count()).toBe(total)
      expect(store.getSyncHead()?.streamSeq).toBe(total)
      // Reopen the database to prove the resumed cursor comes from disk.
      await store.close()
      store = inProcessChatStoreSession(AVA, db)
      expect(count()).toBe(total)
      await sync(false)
      expect(pages.mock.calls[2]?.[1].beforeSequence).toBe(total - 49)
    }
    if (total > 1000) {
      expect(count()).toBe(total)
      await vi.waitFor(() => expect(pages).toHaveBeenCalledTimes(Math.ceil(total / 50)), {
        timeout: 10000
      })
    }
    expect(pages).toHaveBeenCalledTimes(Math.ceil(total / 50) + Number(interrupt))
    expect(count()).toBe(total)
    expect(unreadMessageLabel(count()!)).toBe('99+')
    await store.advanceLocalReadSequence(CONV_ID, total)
    expect(count()).toBe(0)
  } finally {
    await store.close()
    await rm(dir, { recursive: true, force: true })
  }
})
