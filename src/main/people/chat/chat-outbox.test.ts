import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AccountIdSchema } from '../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ClientMessageId,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot, MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import { ChatOutbox } from './chat-outbox'
import type { ChatStoreSession } from './chat-store-ops'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { ChatRequestError, chatSyncClient } from './chat-sync-client'

const AVA = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const BEN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CAL = AccountIdSchema.parse('acct_11223344556677889900aabbccddeeff')
const CONV_A = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')
const CONV_B = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-778899aabbcc')

async function seedConversation(
  store: ChatStoreSession,
  id: ConversationId,
  peer: typeof BEN
): Promise<ConversationSnapshot> {
  const snap: ConversationSnapshot = {
    id,
    kind: 'direct',
    version: 1,
    created_by_account_id: AVA,
    origin: 'native',
    latest_message_sequence: 0,
    created_at: '2026-12-07T22:00:00.000000Z',
    updated_at: '2026-12-07T22:00:00.000000Z',
    members: [
      {
        account_id: AVA,
        display_name: 'Ava',
        avatar_url: null,
        role: 'member',
        membership_state: 'active',
        version: 1,
        last_delivered_sequence: 0,
        last_read_sequence: 0,
        read_outbox_sequence: 0,
        joined_at: '2026-12-07T22:00:00.00000Z',
        left_at: null
      },
      {
        account_id: peer,
        display_name: 'Peer',
        avatar_url: null,
        role: 'member',
        membership_state: 'active',
        version: 1,
        last_delivered_sequence: 0,
        last_read_sequence: 0,
        read_outbox_sequence: 0,
        joined_at: '2026-12-07T22:00:00.00000Z',
        left_at: null
      }
    ],
    preferences: {
      conversation_id: id,
      account_id: AVA,
      version: 1,
      pinned_at: null,
      marked_unread_at: null,
      muted_until: null
    }
  }
  await store.upsertConversation(snap)
  return snap
}

function clientId(n: number): ClientMessageId {
  return ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${n.toString(16).padStart(12, '0')}`)
}

function ackedMessage(
  convId: ConversationId,
  cId: ClientMessageId,
  seq: number,
  body: string
): MessageSnapshot {
  return {
    id: ServerMessageIdSchema.parse(
      `0193a5e1-1b20-7000-9c01-${seq.toString(16).padStart(12, '0')}`
    ),
    client_message_id: cId,
    conversation_id: convId,
    conversation_sequence: seq,
    sender_account_id: AVA,
    kind: 'text',
    body,
    body_format: 'plain',
    reply_to_message_id: null,
    version: 1,
    created_at: '2026-12-07T22:00:05.000000Z',
    edited_at: null,
    deleted_at: null
  }
}

describe('ChatOutbox ordering, retry backoff, 401 refresh, and terminal failures', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('sends strictly in FIFO order per conversation while allowing parallel conversations and retrying transient drops with identical client_message_id', async () => {
    let clock = Date.UTC(2026, 11, 7, 22, 0, 0)
    const store = inProcessChatStoreSession(AVA)
    await seedConversation(store, CONV_A, BEN)
    await seedConversation(store, CONV_B, CAL)

    const attemptsLog: string[] = []
    let convAFailFirst = true
    const seqByConv = new Map<ConversationId, number>()

    const client = chatSyncClient(async (input, init) => {
      const url = new URL(String(input))
      const convId = ConversationIdSchema.parse(url.pathname.split('/')[4])
      const parsed = z
        .object({ client_message_id: ClientMessageIdSchema, body: z.string() })
        .parse(JSON.parse(String(init?.body)))
      attemptsLog.push(`${convId}:${parsed.client_message_id}:${parsed.body}`)
      if (convId === CONV_A && convAFailFirst) {
        convAFailFirst = false
        throw new TypeError('network socket dropped mid-send')
      }
      const seq = (seqByConv.get(convId) ?? 0) + 1
      seqByConv.set(convId, seq)
      return new Response(
        JSON.stringify({
          message: ackedMessage(convId, parsed.client_message_id, seq, parsed.body)
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      )
    })

    const withAuth: WithSyncAuth = async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: 'tok_1' })
    })

    const reachEvents: boolean[] = []
    const outbox = new ChatOutbox({
      store,
      client,
      withAuth,
      onTouched: () => {},
      onReachable: (ok) => {
        reachEvents.push(ok)
      },
      now: () => clock,
      random: () => 0.5
    })

    const m1 = clientId(1)
    const m2 = clientId(2)
    const mB = clientId(3)
    await outbox.enqueue({ conversationId: CONV_A, clientId: m1, body: 'first' })
    await outbox.enqueue({ conversationId: CONV_A, clientId: m2, body: 'second' })
    await outbox.enqueue({ conversationId: CONV_B, clientId: mB, body: 'other-conv' })

    await vi.advanceTimersByTimeAsync(10)
    // CONV_A message 2 NEVER leaps ahead of failed message 1, while CONV_B succeeds independently.
    expect(reachEvents).toContain(false)
    expect(attemptsLog).toEqual([`${CONV_A}:${m1}:first`, `${CONV_B}:${mB}:other-conv`])

    clock += 1_000
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reachEvents.at(-1)).toBe(true)
    expect(attemptsLog).toEqual([
      `${CONV_A}:${m1}:first`,
      `${CONV_B}:${mB}:other-conv`,
      `${CONV_A}:${m1}:first`,
      `${CONV_A}:${m2}:second`
    ])

    const messagesA = (await store.readHistoryPage(CONV_A))!.view.messages
    expect(messagesA.map((m) => [m.body, m.serverSeq, m.state])).toEqual([
      ['first', 1, 'sent'],
      ['second', 2, 'sent']
    ])
    outbox.stop()
    await store.close()
  })

  it('transparently retries after 401 token refresh and marks 4xx refusals failed with manual retry and discard', async () => {
    const store = inProcessChatStoreSession(AVA)
    await seedConversation(store, CONV_A, BEN)

    let currentToken = 'expired_token'
    let blocked = true
    const seenTokens: string[] = []

    const client = chatSyncClient(async (input, init) => {
      const url = new URL(String(input))
      const convId = ConversationIdSchema.parse(url.pathname.split('/')[4])
      const token = String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '')
      const parsed = z
        .object({ client_message_id: ClientMessageIdSchema, body: z.string() })
        .parse(JSON.parse(String(init?.body)))
      seenTokens.push(token)
      if (token === 'expired_token') {
        return new Response(JSON.stringify({ errorCode: 'invalid_session', message: 'Expired' }), {
          status: 401,
          headers: { 'content-type': 'application/json' }
        })
      }
      if (blocked) {
        return new Response(
          JSON.stringify({ error: { code: 'CHAT_BLOCKED', message: 'Blocked' } }),
          {
            status: 403,
            headers: { 'content-type': 'application/json' }
          }
        )
      }
      return new Response(
        JSON.stringify({ message: ackedMessage(convId, parsed.client_message_id, 1, parsed.body) }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      )
    })

    const withAuth: WithSyncAuth = async (call) => {
      try {
        return {
          status: 'ok',
          value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: currentToken })
        }
      } catch (error) {
        if (error instanceof ChatRequestError && error.statusCode === 401) {
          currentToken = 'fresh_token'
          return {
            status: 'ok',
            value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: currentToken })
          }
        }
        throw error
      }
    }

    const outbox = new ChatOutbox({
      store,
      client,
      withAuth,
      onTouched: () => {},
      onReachable: () => {}
    })

    const m1 = clientId(10)
    await outbox.enqueue({ conversationId: CONV_A, clientId: m1, body: 'hello after refresh' })
    await vi.advanceTimersByTimeAsync(10)

    // 401 refreshed to fresh_token, then 403 CHAT_BLOCKED marked terminal failed (no auto-retry).
    expect(seenTokens).toEqual(['expired_token', 'fresh_token'])
    const afterBlock = (await store.readHistoryPage(CONV_A))!.view.messages[0]!
    expect(afterBlock.state).toBe('failed')
    expect(afterBlock.failureReason).toBe('blocked')
    expect(await store.listOutboxHeads()).toHaveLength(0)

    // Manual retry once unblocked succeeds with the same client_message_id.
    blocked = false
    await outbox.retry(m1)
    await vi.advanceTimersByTimeAsync(10)
    expect((await store.readHistoryPage(CONV_A))!.view.messages[0]?.state).toBe('sent')

    // Another blocked message can be discarded cleanly.
    blocked = true
    const m2 = clientId(11)
    await outbox.enqueue({ conversationId: CONV_A, clientId: m2, body: 'discard me' })
    await vi.advanceTimersByTimeAsync(10)
    expect((await store.readHistoryPage(CONV_A))!.view.messages).toHaveLength(2)
    expect(await outbox.discard(m2)).toBe(true)
    expect((await store.readHistoryPage(CONV_A))!.view.messages).toHaveLength(1)

    outbox.stop()
    await store.close()
  })
})
