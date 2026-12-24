import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServerMessageIdSchema } from '../../../shared/conversations/chat-view'
import { ChatServiceDelegationBridge } from './chat-delegation-service-ops'
import { createActiveChatSession } from './chat-session-runner'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import {
  AVA,
  CONV_ID,
  makeBotDelegation,
  makeConversation,
  makeDiscussion
} from './chat-store-test-fixtures'
import { chatSyncClient } from './chat-sync-client'

const delegationId = makeBotDelegation().delegation_id
const snapshot = (version: number, discussion: Parameters<typeof makeDiscussion>[0]) =>
  makeBotDelegation({
    state: 'accepted',
    version,
    discussion: makeDiscussion({ ...discussion, version })
  })

describe('discussion controls', () => {
  const stops: (() => Promise<void>)[] = []
  afterEach(async () => {
    await Promise.all(stops.splice(0).map((stop) => stop()))
  })

  async function setup(respond: (method: string, path: string, body: unknown) => Response) {
    const store = inProcessChatStoreSession(AVA)
    await store.upsertConversation(makeConversation())
    const request = vi.fn<typeof fetch>(async (input, init) =>
      respond(
        init?.method ?? 'GET',
        new URL(String(input)).pathname,
        init?.body ? JSON.parse(String(init.body)) : null
      )
    )
    const client = chatSyncClient(request)
    const emit = vi.fn()
    const cb = { isCurrent: () => true, emit, teardownIfCurrent: vi.fn() }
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
    stops.push(() => store.close())
    const bridge = new ChatServiceDelegationBridge(() => ({
      session,
      client,
      withAuth: session.withAuth,
      cb
    }))
    const events = vi.fn()
    bridge.onDelegationEvent(events)
    return { bridge, request, emit, events, store }
  }

  it.each([
    ['pause', {}],
    ['resume', {}],
    ['extend', {}],
    ['approve', {}],
    ['close', { outcome: 'stopped', resultText: 'Ended by Ava.' }]
  ] as const)('posts %s, stores the answer and tells listeners', async (action, extra) => {
    const { bridge, request, emit, events, store } = await setup(() =>
      Response.json({ delegation: snapshot(5, { phase: 'paused', pause_reason: 'owner' }) })
    )
    const res = await bridge.discussion[action]({
      delegationId,
      expectedVersion: 4,
      outcome: 'stopped',
      resultText: 'Ended by Ava.'
    })

    expect(res).toMatchObject({ ok: true, value: { discussion: { pauseReason: 'owner' } } })
    const [url, init] = request.mock.calls[0]!
    expect(String(url)).toBe(
      `https://example.invalid/v2/chat/delegations/${delegationId}/discussion/${action}`
    )
    expect(JSON.parse(String(init?.body))).toEqual({
      client_operation_id: expect.any(String),
      expected_version: 4,
      ...('outcome' in extra ? { outcome: extra.outcome, result_text: extra.resultText } : {})
    })
    expect(emit).toHaveBeenCalledWith([CONV_ID])
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ kind: 'discussion.updated' }))
    expect((await store.getDelegation(delegationId))?.version).toBe(5)
  })

  it('reads the discussion again when the server has moved on', async () => {
    const { bridge, store, events } = await setup((method) =>
      method === 'POST'
        ? Response.json({ error: { code: 'DISCUSSION_STATE_CONFLICT' } }, { status: 409 })
        : Response.json({
            delegation: snapshot(7, { phase: 'closed', outcome: 'concluded' }),
            events: []
          })
    )
    const res = await bridge.discussion.pause({ delegationId, expectedVersion: 4 })

    expect(res).toMatchObject({
      ok: false,
      error: { kind: 'refused', discussionCode: 'DISCUSSION_STATE_CONFLICT' }
    })
    expect((await store.getDelegation(delegationId))?.discussion).toMatchObject({
      phase: 'closed',
      outcome: 'concluded'
    })
    expect(events).toHaveBeenCalledOnce()
  })

  const draft = { finalDraftSha256: '9f2c', finalDraftVersion: 2 }

  it('approves only the exact draft the owner read, and reads the new one when it changed', async () => {
    const { bridge, request, store } = await setup((method) =>
      method === 'POST'
        ? Response.json({ error: { code: 'DISCUSSION_DRAFT_CHANGED' } }, { status: 409 })
        : Response.json({
            delegation: snapshot(8, {
              phase: 'paused',
              pause_reason: 'approval',
              revision: 2,
              final_draft: {
                version: 3,
                sha256: 'aa11',
                text: 'Launch in June.',
                status: 'pending_signoff'
              }
            }),
            events: []
          })
    )
    const res = await bridge.discussion.approve({ delegationId, expectedVersion: 4, ...draft })
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toMatchObject({
      final_draft_sha256: '9f2c',
      final_draft_version: 2
    })
    expect(res).toMatchObject({ ok: false, error: { discussionCode: 'DISCUSSION_DRAFT_CHANGED' } })
    // Nothing was approved; the draft shown next is the new one.
    expect(request).toHaveBeenCalledTimes(2)
    expect((await store.getDelegation(delegationId))?.discussion?.finalDraft).toMatchObject({
      version: 3,
      sha256: 'aa11',
      text: 'Launch in June.'
    })
  })

  it.each([
    ['continue', {}, 'continue'],
    ['takeOver', {}, 'take-over'],
    ['handBack', {}, 'hand-back'],
    ['decide', { action: 'request-changes', note: 'Ship in June' }, 'request-changes'],
    ['decide', { action: 'decline' }, 'decline'],
    ['decide', { action: 'stop' }, 'stop']
  ] as const)('posts %s %j', async (method, extra, route) => {
    const { bridge, request } = await setup(() => Response.json({ delegation: snapshot(5, {}) }))
    const args = { delegationId, expectedVersion: 4, action: 'stop' as const, ...extra }
    expect(await bridge.discussion[method](args)).toMatchObject({ ok: true })
    const [url, init] = request.mock.calls[0]!
    expect(new URL(String(url)).pathname).toBe(
      `/v2/chat/delegations/${delegationId}/discussion/${route}`
    )
    expect(JSON.parse(String(init?.body))).toEqual({
      client_operation_id: expect.any(String),
      expected_version: 4,
      ...('note' in extra ? { note: extra.note } : {})
    })
  })

  it('answers one question', async () => {
    const { bridge, request } = await setup(() => Response.json({ delegation: snapshot(5, {}) }))
    await bridge.discussion.answerQuestion({ delegationId, questionId: 'q3', answer: 'Four' })
    const [url, init] = request.mock.calls[0]!
    expect(String(url)).toMatch(/\/discussion\/questions\/q3\/answer$/)
    expect(JSON.parse(String(init?.body))).toMatchObject({ answer: 'Four' })
  })

  it('asks again for a discussion that did not start, and keeps the one that opened', async () => {
    const { bridge, request, emit, store } = await setup(() =>
      Response.json(
        {
          discussion_trigger: { status: 'held', reason: 'PEER_BOT_OFFLINE', retryable: true },
          delegation: snapshot(1, { phase: 'paused', pause_reason: 'bot_offline', revision: 2 })
        },
        { status: 201 }
      )
    )
    const messageId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
    const res = await bridge.discussion.retry({
      conversationId: CONV_ID,
      messageId,
      body: '@Mine @Theirs talk',
      botIds: []
    })
    expect(res).toMatchObject({ ok: true, value: { trigger: { status: 'held' } } })
    expect(new URL(String(request.mock.calls[0]![0])).pathname).toBe(
      `/v2/chat/conversations/${CONV_ID}/messages/${messageId}/discussion`
    )
    expect(emit).toHaveBeenCalledWith([CONV_ID])
    expect((await store.getDelegation(delegationId))?.discussion?.pauseReason).toBe('bot_offline')
  })

  it('says why a retry was refused again', async () => {
    const { bridge } = await setup(() =>
      Response.json(
        { error: { code: 'DISCUSSION_NOT_STARTED', reason: 'PEER_VERSION_UNSUPPORTED' } },
        { status: 409 }
      )
    )
    expect(
      await bridge.discussion.retry({
        conversationId: CONV_ID,
        messageId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff'),
        body: '',
        botIds: []
      })
    ).toMatchObject({
      ok: false,
      error: {
        discussionCode: 'DISCUSSION_NOT_STARTED',
        discussionReason: 'PEER_VERSION_UNSUPPORTED'
      }
    })
  })

  it('shows at once a discussion that a new tier just agreed', async () => {
    const { bridge, request, emit, store } = await setup((method) =>
      method === 'PUT'
        ? Response.json({
            policy: null,
            effective: { tier: 'full_access', source: 'conversation' },
            applied: [{ delegation_id: delegationId, result: 'agreed' }]
          })
        : Response.json({
            delegation: snapshot(9, {
              phase: 'closed',
              outcome: 'concluded',
              close_reason: 'agreed'
            }),
            events: []
          })
    )
    const res = await bridge.discussion.setSignoff({
      delegationId,
      tier: 'full_access',
      scope: 'conversation'
    })
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
      tier: 'full_access',
      scope: 'conversation'
    })
    expect(res).toMatchObject({
      ok: true,
      value: { effective: { tier: 'full_access', source: 'conversation' } }
    })
    expect(emit).toHaveBeenCalledWith([CONV_ID])
    expect((await store.getDelegation(delegationId))?.discussion?.closeReason).toBe('agreed')
  })

  it('reads, sets and removes the owner’s own policy for one pair', async () => {
    const { bridge, request } = await setup((method, path) =>
      path.endsWith('/effective') || method !== 'GET'
        ? Response.json({
            tier: 'ask_on_key_actions',
            source: 'pair',
            effective: { tier: 'ask_every_time', source: 'default' }
          })
        : Response.json({ policies: [] })
    )
    const key = { botId: 'bot_a', peerAccountId: 'acct_b' }
    expect(await bridge.discussion.listSignoffPolicies({ botId: 'bot_a' })).toEqual({
      ok: true,
      value: []
    })
    expect(await bridge.discussion.effectiveSignoff(key)).toEqual({
      ok: true,
      value: { tier: 'ask_on_key_actions', source: 'pair' }
    })
    await bridge.discussion.putSignoffPolicy({ ...key, tier: 'full_access' })
    await bridge.discussion.deleteSignoffPolicy(key)
    expect(
      request.mock.calls.map(([url, init]) => {
        const { pathname, search } = new URL(String(url))
        return `${init?.method} ${pathname}${search}`
      })
    ).toEqual([
      'GET /v2/chat/discussion-signoff-policies?bot_id=bot_a',
      'GET /v2/chat/discussion-signoff-policies/effective?bot_id=bot_a&peer_account_id=acct_b',
      'PUT /v2/chat/discussion-signoff-policies',
      'DELETE /v2/chat/discussion-signoff-policies?bot_id=bot_a&peer_account_id=acct_b'
    ])
    expect(JSON.parse(String(request.mock.calls[2]![1]?.body))).toEqual({
      bot_id: 'bot_a',
      peer_account_id: 'acct_b',
      conversation_id: null,
      tier: 'full_access'
    })
  })

  it('lists the discussion ledger', async () => {
    const { bridge, request } = await setup(() =>
      Response.json({
        events: [
          {
            event_id: 'e1',
            event_kind: 'paused',
            actor_kind: 'person',
            actor_account_id: AVA,
            created_at: '2026-12-07T22:00:00Z'
          }
        ]
      })
    )
    expect(await bridge.discussion.listEvents({ delegationId })).toMatchObject({
      ok: true,
      value: [{ kind: 'paused', actorAccountId: AVA }]
    })
    expect(String(request.mock.calls[0]![0])).toContain('/discussion/events')
  })

  it('sends a comment on a delegation to its own route', async () => {
    const { bridge, request } = await setup(() => Response.json({ delegation: snapshot(5, {}) }))
    expect(await bridge.discussion.comment({ delegationId, text: 'Mind the cost' })).toMatchObject({
      ok: true
    })
    const [url, init] = request.mock.calls[0]!
    expect(String(url)).toMatch(/\/v2\/chat\/delegations\/[^/]+\/comments$/)
    expect(JSON.parse(String(init?.body))).toMatchObject({ body: 'Mind the cost' })
  })

  it('reads what people wrote to steer it along with the delegation', async () => {
    const steering = { message_id: 'm1', sender_user_id: AVA, body: 'Keep the event' }
    const created_at = '2026-12-07T22:00:00Z'
    const comment = {
      comment_id: 'c1',
      actor_account_id: AVA,
      body: 'Mind',
      steers: true,
      created_at
    }
    // The service lists a comment that steers in both places.
    const both = [steering, { ...steering, message_id: 'c1', source: 'comment' }]
    const { bridge } = await setup(() =>
      Response.json({
        delegation: { ...snapshot(5, { steering_messages: both }), comments: [comment] },
        events: []
      })
    )
    expect(await bridge.get({ delegationId })).toMatchObject({
      ok: true,
      value: {
        steering: [{ messageId: 'm1', accountId: AVA, text: 'Keep the event', createdAt: null }],
        comments: [{ id: 'c1', accountId: AVA, text: 'Mind', steers: true, createdAt: created_at }]
      }
    })
  })
})
