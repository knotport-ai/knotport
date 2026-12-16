import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrivateCopilotEvaluationResult } from './private-copilot-evaluator'
import {
  ACCOUNT_A,
  ACCOUNT_B,
  createPrivateCopilotHarness,
  flushMicrotasks,
  makeChatSnapshot,
  makeGroupView,
  makeIncomingMessage,
  PEER_C,
  SHARED_GROUP_ID
} from './private-copilot-test-harness'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('GroupPrivateCopilotService — hard fences and rate/concurrency/cost limits', () => {
  let cleanups: (() => void)[] = []
  afterEach(() => {
    for (const fn of cleanups) {
      fn()
    }
    cleanups = []
    vi.restoreAllMocks()
  })

  const makeHarness = (...args: Parameters<typeof createPrivateCopilotHarness>) => {
    const h = createPrivateCopilotHarness(...args)
    cleanups.push(h.cleanup)
    return h
  }

  it.each(['leave', 'revoke', 'close', 'pause', 'disable', 'account-switch'] as const)(
    'immediately aborts in-flight evaluation and discards late writes on %s',
    async (trigger) => {
      const pending = deferred<PrivateCopilotEvaluationResult>()
      const signals: AbortSignal[] = []
      const h = makeHarness({
        evaluator: async (input) => {
          signals.push(input.signal)
          // Deliberately ignores AbortSignal and resolves late to verify post-await write fence!
          return pending.promise
        }
      })
      h.service.setConfig({ conversationId: SHARED_GROUP_ID, enabled: true })
      h.service.handleChatEvent({
        snapshot: h.getSnapshot(),
        touchedConversationIds: [SHARED_GROUP_ID],
        pushedMessages: [makeIncomingMessage({ serverSeq: 6 })]
      })
      await flushMicrotasks()
      expect(h.service.activeEvaluationCount(SHARED_GROUP_ID)).toBe(1)

      if (trigger === 'leave' || trigger === 'revoke') {
        const nextSnap = makeChatSnapshot(ACCOUNT_A, [
          makeGroupView({
            members: [
              {
                accountId: ACCOUNT_A,
                displayName: 'Alice',
                membershipState: trigger === 'leave' ? 'left' : 'removed'
              },
              { accountId: ACCOUNT_B, displayName: 'Bob' }
            ]
          })
        ])
        h.setSnapshot(nextSnap)
        h.service.handleChatEvent({ snapshot: nextSnap, touchedConversationIds: [SHARED_GROUP_ID] })
      } else if (trigger === 'close') {
        const nextSnap = makeChatSnapshot(ACCOUNT_A, [
          makeGroupView({
            closedAt: '2026-01-01T00:12:00.000Z',
            members: [
              { accountId: ACCOUNT_A, displayName: 'Alice' },
              { accountId: ACCOUNT_B, displayName: 'Bob' }
            ]
          })
        ])
        h.setSnapshot(nextSnap)
        h.service.handleChatEvent({ snapshot: nextSnap, touchedConversationIds: [SHARED_GROUP_ID] })
      } else if (trigger === 'pause') {
        h.service.setConfig({ conversationId: SHARED_GROUP_ID, paused: true })
      } else if (trigger === 'disable') {
        h.service.setConfig({ conversationId: SHARED_GROUP_ID, enabled: false })
      } else {
        h.setAccount(ACCOUNT_B, makeChatSnapshot(ACCOUNT_B, [makeGroupView({ members: [{ accountId: ACCOUNT_B, displayName: 'Bob' }] })]))
      }

      expect(signals[0]?.aborted).toBe(true)

      // Resolve late callback AFTER the fence tripped
      pending.resolve({
        action: 'suggest',
        title: 'Late stale suggestion that must never land',
        summary: 'Must be discarded',
        evidence: 'Late evidence',
        suggestedScope: 'Must not persist',
        draftReply: null,
        estimatedCostMicroUsd: 250
      })
      await flushMicrotasks()

      const snap = h.service.snapshot()
      if (snap.status === 'ready') {
        const conv = snap.conversations[SHARED_GROUP_ID]
        expect(conv?.suggestions ?? []).toEqual([])
        expect(conv?.notifications ?? []).toEqual([])
      }
    }
  )

  it('enforces concurrency cap, sliding-window rate limit, and daily cost cap', async () => {
    const firstPending = deferred<PrivateCopilotEvaluationResult>()
    let callCount = 0
    const h = makeHarness({
      limits: {
        maxConcurrentPerConversation: 1,
        maxConcurrentGlobal: 1,
        maxEvaluationsPerWindowPerConversation: 2,
        maxEvaluationsPerWindowGlobal: 2,
        rateWindowMs: 60_000,
        dailyCostCapMicroUsdPerConversation: 500,
        dailyCostCapMicroUsdGlobal: 500
      },
      evaluator: async (input) => {
        callCount += 1
        if (callCount === 1) {
          return firstPending.promise
        }
        return {
          action: 'suggest',
          title: `Suggestion ${callCount} for ${input.senderName}`,
          summary: 'Bounded evaluation',
          evidence: 'Evidence',
          suggestedScope: 'Scope',
          draftReply: null,
          estimatedCostMicroUsd: 300
        }
      }
    })
    h.service.setConfig({ conversationId: SHARED_GROUP_ID, enabled: true })

    // Message 1 starts in-flight; Message 2 hits concurrency cap = 1 and is dropped cleanly
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000601',
          serverId: '0193a600-1001-7000-8000-000000000601',
          serverSeq: 6
        }),
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000602',
          serverId: '0193a600-1001-7000-8000-000000000602',
          serverSeq: 7
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)

    // Finish Message 1 (spend = 300 / 500 micro-USD)
    firstPending.resolve({
      action: 'suggest',
      title: 'First suggestion',
      summary: 'Summary 1',
      evidence: 'Evidence 1',
      suggestedScope: 'Scope 1',
      draftReply: null,
      estimatedCostMicroUsd: 300
    })
    await flushMicrotasks()

    // Message 3 runs (2nd in rate window, pushes spend to 600 >= 500 cap)
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000603',
          serverId: '0193a600-1001-7000-8000-000000000603',
          serverSeq: 8
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(2)

    // Message 4 hits cost cap (600 >= 500) -> blocked cleanly
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000604',
          serverId: '0193a600-1001-7000-8000-000000000604',
          serverSeq: 9
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(2)
    const snap = h.service.snapshot()
    if (snap.status === 'ready') {
      expect(snap.conversations[SHARED_GROUP_ID]?.limitState).toBe('cost_capped')
    }
  })

  it('enforces rate limit independently of cost cap', async () => {
    const h = makeHarness({
      limits: {
        maxConcurrentPerConversation: 2,
        maxConcurrentGlobal: 2,
        maxEvaluationsPerWindowPerConversation: 1,
        maxEvaluationsPerWindowGlobal: 1,
        rateWindowMs: 60_000,
        dailyCostCapMicroUsdPerConversation: 100_000,
        dailyCostCapMicroUsdGlobal: 100_000
      }
    })
    h.service.setConfig({ conversationId: SHARED_GROUP_ID, enabled: true })

    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000701',
          serverId: '0193a600-1001-7000-8000-000000000701',
          serverSeq: 6
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)

    // Second message within same 60s window hits rate_limited
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000702',
          serverId: '0193a600-1001-7000-8000-000000000702',
          serverSeq: 7
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)
    const snap = h.service.snapshot()
    if (snap.status === 'ready') {
      expect(snap.conversations[SHARED_GROUP_ID]?.limitState).toBe('rate_limited')
    }

    // After sliding window passes, new message is admitted cleanly
    h.advanceMs(61_000)
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [SHARED_GROUP_ID],
      pushedMessages: [
        makeIncomingMessage({
          clientId: '0193a600-0001-7000-8000-000000000703',
          serverId: '0193a600-1001-7000-8000-000000000703',
          serverSeq: 8,
          senderId: PEER_C
        })
      ]
    })
    await flushMicrotasks()
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(2)
  })
})
