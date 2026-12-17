import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runChatSyncCycle } from './chat-session-sync'
import type { ActiveChatSession, ChatSessionRunnerCallbacks } from './chat-session-runner'
import type { ChatSyncClient } from './chat-sync-client'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { unreadMessageLabel } from '../../../shared/notifications/unread-messages'
import { expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot } from '../../../shared/conversations/chat-wire'
import { ChatStore } from './chat-store'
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
  const session = {
    accountId: AVA,
    store,
    reachable: true,
    hydratedFromStore: true,
    syncChain: Promise.resolve(),
    realtime: { start: vi.fn() },
    receipts: { flush: vi.fn() },
    outbox: { wake: vi.fn() }
  } as unknown as ActiveChatSession
  const conversation = { ...makeConversation(), kind, latest_message_sequence: total }
  const messages = Array.from({ length: total }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0')
    return {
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
    }
  })
  let interrupted = false
  const pages = vi.fn(
    async (
      _auth: unknown,
      { beforeSequence, limit }: { beforeSequence: number | null; limit: number }
    ) => {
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
  const client = {
    listConversations: async () => ({
      conversations: [conversation],
      latest_messages: messages.slice(-1),
      next_cursor: 'cursor',
      last_stream_seq: total
    }),
    sync: async () => ({
      events: [],
      next_cursor: 'cursor2',
      last_stream_seq: total,
      has_more: false
    }),
    listMessages: pages
  } as unknown as ChatSyncClient
  const callbacks = {
    isCurrent: () => true,
    emit: vi.fn()
  } as unknown as ChatSessionRunnerCallbacks
  const count = () =>
    (store.getConversationView(CONV_ID) ?? store.getGroupView(CONV_ID))?.unreadCount
  try {
    await runChatSyncCycle(
      session,
      client,
      async (call) => ({ status: 'ok', value: await call({} as never) }),
      callbacks,
      true
    )
    if (interrupt) {
      expect(count()).toBe(50)
      expect(store.getSyncHead()?.streamSeq).toBe(total)
      // Reopen the database to prove the resumed cursor comes from disk.
      await store.close()
      store = inProcessChatStoreSession(AVA, db)
      expect(count()).toBe(50)
      await runChatSyncCycle(
        { ...session, store, reachable: true, hydratedFromStore: false },
        client,
        async (call) => ({ status: 'ok', value: await call({} as never) }),
        callbacks,
        false
      )
      expect(pages.mock.calls[2]?.[1].beforeSequence).toBe(total - 49)
    }
    if (total > 1000) {
      expect(count()).toBeLessThan(total)
      await vi.waitFor(() => expect(count()).toBe(total), { timeout: 10000 })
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
