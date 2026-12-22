import { afterEach, describe, expect, it, vi } from 'vitest'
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
