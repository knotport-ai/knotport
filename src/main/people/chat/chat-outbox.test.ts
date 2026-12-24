import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  attachedBotHostRecovery,
  attachedPeopleChat
} from '../../core-desktop/attached-people-chat'
import { setActiveSink } from '../../observability/tracer'
import { OwnerCommandSigner } from '../../security/owner-command-signer'
import { z } from 'zod'
import { AccountIdSchema } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ClientMessageId,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import { discussionTriggerOf } from '../../../shared/conversations/discussion-trigger'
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
  peer: typeof BEN,
  kind: 'direct' | 'group' = 'direct'
): Promise<ConversationSnapshot> {
  const snap: ConversationSnapshot = {
    id,
    kind,
    group_title: kind === 'group' ? 'Fixture group' : null,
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
  await (kind === 'group' ? store.upsertGroupConversation(snap) : store.upsertConversation(snap))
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

  it('sends composed messages strictly, never a bot reply, and keeps what became of the discussion', async () => {
    const store = inProcessChatStoreSession(AVA)
    await seedConversation(store, CONV_A, BEN)
    const modes: unknown[] = []
    const client = chatSyncClient(async (_input, init) => {
      const sent = z
        .object({
          client_message_id: ClientMessageIdSchema,
          body: z.string(),
          discussion_mode: z.string().optional()
        })
        .parse(JSON.parse(String(init?.body)))
      modes.push(sent.discussion_mode)
      const answer = {
        message: ackedMessage(CONV_A, sent.client_message_id, modes.length, sent.body),
        ...(modes.length === 1
          ? {
              discussion_trigger: {
                version: 1,
                status: 'held',
                reason: 'PEER_BOT_OFFLINE',
                peer_bot_id: 'bot_peer',
                retryable: true
              }
            }
          : {})
      }
      return new Response(JSON.stringify(answer), {
        status: 201,
        headers: { 'content-type': 'application/json' }
      })
    })
    const outbox = new ChatOutbox({
      store,
      client,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: 'tok_1' })
      }),
      onTouched: () => {},
      onReachable: () => {}
    })
    await outbox.enqueue({
      conversationId: CONV_A,
      clientId: clientId(20),
      body: 'please settle it'
    })
    await vi.advanceTimersByTimeAsync(10)
    await outbox.enqueue({
      conversationId: CONV_A,
      clientId: clientId(21),
      body: 'a reply',
      kind: 'bot_reply',
      senderBotId: BotIdSchema.parse('fixture-bot')
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(modes).toEqual(['strict', undefined])
    const [first] = (await store.readHistoryPage(CONV_A))!.view.messages
    expect(discussionTriggerOf(first?.metadata)).toMatchObject({
      status: 'held',
      reason: 'PEER_BOT_OFFLINE',
      retryable: true
    })
    outbox.stop()
    await store.close()
  })
})

async function sendMention(options: {
  attached?: boolean
  unregistered?: boolean
  missingSigner?: boolean
  failedRenewal?: boolean
  group?: boolean
  errors?: string[]
  status?: number
  refusedLease?: boolean
  otherOwner?: boolean
}) {
  const store = inProcessChatStoreSession(AVA)
  const conversation = await seedConversation(
    store,
    CONV_A,
    BEN,
    options.group ? 'group' : 'direct'
  )
  const folder = await mkdtemp(join(tmpdir(), 'chat-send-test-'))
  const signer = new OwnerCommandSigner({
    filePath: join(folder, 'fixture'),
    secretStore: null,
    deviceId: 'fixture'
  })
  await signer.ensurePersisted()
  const id = clientId(42)
  const botId = BotIdSchema.parse('fixture-bot')
  const text = '@Helper Test message'
  const posts: string[] = []
  const traces: unknown[] = []
  const recover = vi.fn(async () => !options.failedRenewal)
  const requireBot = vi.fn(async () => {
    if (options.refusedLease) {
      throw new ChatRequestError(403, 'BOT_HOST_MISMATCH', null, false, null)
    }
  })
  const onOwnTrigger = vi.fn()
  const registered = () => !options.unregistered
  const cloud = chatSyncClient(
    async (_, init) => {
      if (init?.method === 'GET') {
        return Response.json({
          conversation: {
            ...conversation,
            kind: options.group ? 'group' : 'direct',
            bot_members: options.otherOwner
              ? [
                  {
                    bot_id: botId,
                    owner_account_id: BEN,
                    invited_by_account_id: BEN,
                    display_name: 'Helper',
                    agent_kind: 'codex',
                    membership_state: 'active',
                    version: 1,
                    avatar_descriptor: {
                      source: 'generated',
                      style: 'gaze-3d',
                      seed: botId,
                      version: 1,
                      renderer_version: null,
                      uploaded_asset: null
                    },
                    joined_at: conversation.created_at,
                    left_at: null
                  }
                ]
              : []
          }
        })
      }
      posts.push(String(init?.body))
      const code = options.errors?.[posts.length - 1]
      if (code) {
        return Response.json(
          { error: { code, message: 'Private response' } },
          { status: options.status ?? 403 }
        )
      }
      return Response.json({ message: ackedMessage(CONV_A, id, 1, text) }, { status: 201 })
    },
    {
      ownerCommandSigner: options.missingSigner ? null : signer,
      getAccountId: () => AVA,
      requireSignatureForBot: options.attached ? registered : undefined,
      prepareBotHostRecovery: options.attached
        ? attachedBotHostRecovery(registered, requireBot, () => {})
        : (ids) => (registered() && ids.length === 1 && ids[0] === botId ? recover : undefined)
    }
  )
  const client = options.attached
    ? attachedPeopleChat({
        cloud,
        accountId: AVA,
        assertCurrent: () => {},
        isRegistered: registered,
        requireBot,
        onOwnTrigger
      }).client
    : cloud
  const outbox = new ChatOutbox({
    store,
    client,
    withAuth: async (call) => {
      const auth = { baseUrl: 'https://example.test', accessToken: 'fixture' }
      try {
        return { status: 'ok', value: await call(auth) }
      } catch (error) {
        if (error instanceof ChatRequestError && error.statusCode === 401) {
          return { status: 'ok', value: await call(auth) }
        }
        throw error
      }
    },
    onTouched: () => {},
    onReachable: () => {}
  })
  onTestFinished(async () => {
    setActiveSink(null)
    outbox.stop()
    await store.close()
    await rm(folder, { recursive: true, force: true })
  })
  setActiveSink({
    push: (record) => {
      const span = z
        .object({ name: z.literal('people.chat.send.failed'), attributes: z.unknown() })
        .safeParse(record)
      if (span.success) {
        traces.push(span.data.attributes)
      }
    },
    flush() {},
    close() {}
  })
  const metadata = { auto_invite_permissions: { [botId]: 'owner' } }
  await outbox.enqueue({
    conversationId: CONV_A,
    clientId: id,
    body: text,
    mentions: [{ kind: 'bot', botId, label: 'Helper' }],
    metadata
  })
  await vi.waitFor(async () => expect(await store.listOutboxHeads()).toHaveLength(0))
  const page = options.group
    ? await store.readGroupHistoryPage(CONV_A)
    : await store.readHistoryPage(CONV_A)
  const messages = page!.view.messages
  expect(messages).toHaveLength(1)
  for (const post of posts) {
    expect(JSON.parse(post)).toMatchObject({
      client_message_id: id,
      body: text,
      mentions: [{ kind: 'bot', bot_id: botId, label: 'Helper' }],
      metadata,
      owner_command_signature: { bot_id: botId, signed_payload: text }
    })
  }
  return { posts, traces, recover, requireBot, onOwnTrigger, message: messages[0]! }
}

const unavailable = 'BOT_HOST_UNAVAILABLE'
it.each([false, true])(
  'retries a first DM mention once with the exact signed payload (attached=%s)',
  async (attached) => {
    const result = await sendMention({ attached, errors: [unavailable] })
    expect(result.posts).toHaveLength(2)
    expect(result.posts[1]).toBe(result.posts[0])
    expect(result.recover).toHaveBeenCalledTimes(attached ? 0 : 1)
    expect(result.message.state).toBe('sent')
    // The attached window verifies the initial route and renews it once on refusal.
    expect(result.requireBot).toHaveBeenCalledTimes(attached ? 2 : 0)
    expect(result.onOwnTrigger).toHaveBeenCalledTimes(attached ? 1 : 0)
    expect(result.traces).toEqual([
      {
        stage: 'host-recovery',
        status: 403,
        code: 'bot-host-unavailable',
        route: '/v2/chat/conversations/:conversationId/messages'
      }
    ])
  }
)

it('renews a group Bot host and retries the same signed mention', async () => {
  const result = await sendMention({ group: true, errors: [unavailable] })
  expect(result.recover).toHaveBeenCalledTimes(1)
  expect(result.posts).toHaveLength(2)
  expect(result.posts[1]).toBe(result.posts[0])
  expect(result.message.state).toBe('sent')
})

it.each([{ unregistered: true }, { group: true }, { otherOwner: true }, { missingSigner: true }])(
  'rejects an unauthorized attached invite before POST (%o)',
  async (scenario) => {
    const result = await sendMention({ attached: true, ...scenario })
    expect(result.posts).toEqual([])
    expect(result.traces).toEqual([
      {
        stage: 'outbox',
        status: 403,
        code: scenario.missingSigner ? 'bot-signature-rejected' : 'attached-access-required',
        route: '/v2/chat/conversations/:conversationId/messages'
      }
    ])
    expect(result.recover).not.toHaveBeenCalled()
    expect(result.message.state).toBe('failed')
    expect(result.onOwnTrigger).not.toHaveBeenCalled()
  }
)

it.each([false, true])(
  'stops after one recovery attempt if still unavailable (renewal failed=%s)',
  async (failedRenewal) => {
    const result = await sendMention({ failedRenewal, errors: [unavailable, unavailable] })
    expect(result.posts).toHaveLength(failedRenewal ? 1 : 2)
    expect(result.recover).toHaveBeenCalledTimes(1)
    expect(result.message.failureReason).toBe('bot-host-unavailable')
  }
)

it.each([
  ['BOT_MENTION_OWNER_ONLY', 'bot-mention-owner-only'],
  ['COMMAND_SIGNER_KEY_MISMATCH', 'bot-signature-rejected'],
  ['OWNER_COMMAND_SIGNATURE_REQUIRED', 'bot-signature-rejected'],
  ['BOT_HOST_MISMATCH', 'bot-host-unavailable'],
  ['unknown-private-code', 'forbidden']
])('never retries or logs arbitrary response fields for %s', async (code, reason) => {
  const result = await sendMention({ errors: [code] })
  expect(result.posts).toHaveLength(1)
  expect(result.recover).not.toHaveBeenCalled()
  expect(result.message.failureReason).toBe(reason)
  expect(result.traces).toEqual([
    {
      stage: 'outbox',
      status: 403,
      code: code === 'BOT_HOST_MISMATCH' ? 'bot-host-mismatch' : reason,
      route: '/v2/chat/conversations/:conversationId/messages'
    }
  ])
})

it('does not refresh a peer bot on this host', async () => {
  const result = await sendMention({ unregistered: true, errors: [unavailable] })
  expect(result.posts).toHaveLength(1)
  expect(result.recover).not.toHaveBeenCalled()
  expect(result.message.state).toBe('failed')
})

it('keeps a signature 401 out of session refresh and backoff', async () => {
  const result = await sendMention({ errors: ['INVALID_COMMAND_SIGNATURE'], status: 401 })
  expect(result.posts).toHaveLength(1)
  expect(result.recover).not.toHaveBeenCalled()
  expect(result.message.failureReason).toBe('bot-signature-rejected')
  expect(result.traces).toEqual([
    {
      stage: 'outbox',
      status: 401,
      code: 'bot-signature-rejected',
      route: '/v2/chat/conversations/:conversationId/messages'
    }
  ])
})

it('requires the registered route to renew before a first attached invitation', async () => {
  const result = await sendMention({ attached: true, refusedLease: true })
  expect(result.posts).toEqual([])
  expect(result.requireBot).toHaveBeenCalledTimes(1)
  expect(result.recover).not.toHaveBeenCalled()
  expect(result.message.failureReason).toBe('bot-host-unavailable')
})
