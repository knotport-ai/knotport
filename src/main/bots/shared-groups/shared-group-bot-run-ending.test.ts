import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { ChatRequestError } from '../../people/chat/chat-http-request'
import { makeTestBot } from '../bot.test-fixture'
import {
  AUTH,
  BOT_ID,
  MSG_ID,
  PEER_ID,
  RUN_ID,
  makeClaimedRun,
  withAuth
} from './desktop-shared-group-bot-runner.test-fixture'
import {
  MEMBER_BOT_FAILURE_REPLY,
  MEMBER_BOT_FAILURE_REPLY_OWNER_UNAWARE
} from './non-owner-confinement-enforcement'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { SharedGroupBotRunner } from './shared-group-bot-runner'
import type { ExecuteBotTurnInput, SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import { SharedTurnFailureError } from './shared-turn-failure'

const DELEGATION_ID = '0193a700-9999-7000-8000-000000000099'

const runEnded = (code: string, failureCode?: string) =>
  new ChatRequestError(409, code, null, false, null, failureCode)

function scenario(
  options: {
    delegation?: boolean
    peer?: boolean
    executeTurn?: (input: ExecuteBotTurnInput) => Promise<{ replyText: string }>
    onTurnFailed?: SharedGroupBotRunnerDeps['onTurnFailed']
    postsRefused?: boolean
    /** The Item an earlier claim of the run left behind. */
    keptItem?: { uid: string; open: boolean }
    leaseAttempts?: number
    renewBotHost?: SharedGroupBotRunnerDeps['renewBotHost']
  } = {}
) {
  const base = makeClaimedRun()
  const kind = options.delegation ? 'delegation' : 'mention'
  const claimed: ClaimedAgentRunSnapshot = makeClaimedRun({
    trigger_kind: kind,
    lease_attempts: options.leaseAttempts ?? 1,
    delegation_id: options.delegation ? DELEGATION_ID : null,
    ...(options.peer ? { requester_account_id: PEER_ID } : {}),
    frozen_identity: {
      ...base.frozen_identity,
      trigger_kind: kind,
      ...(options.peer ? { requester_account_id: PEER_ID, is_owner_request: false } : {})
    }
  })
  const heartbeats: (Error | null)[] = []
  const heartbeatAgentRun = vi.fn(async () => {
    const refusal = heartbeats.shift()
    if (refusal) {
      throw refusal
    }
    return claimed
  })
  const claimAgentRun = vi.fn(async () => claimed)
  const completeAgentRun = vi.fn(async () => ({
    ...claimed,
    state: 'failed' as const,
    reply_message_id: null,
    failure_code: null,
    completed_at: '2026-12-08T19:11:00.000Z',
    offline_notified_at: null
  }))
  const sendBotReply = vi.fn(async (_auth: unknown, _reply: { body: string }) => {
    if (options.postsRefused) {
      throw runEnded('BOT_HOST_MISMATCH')
    }
    return {}
  })
  const closed: unknown[][] = []
  const added: (string | undefined)[] = []
  const botItems: SharedGroupBotItemsPort = {
    add: async (input) => {
      added.push(input.uid)
      return { uid: 'item_1', eventId: 1, created: true }
    },
    ...(options.keptItem ? { findRunItem: async () => options.keptItem ?? null } : {}),
    set: async (uid) => ({ uid, eventId: 2 }),
    close: async (...args) => {
      closed.push(args)
      return { uid: args[0], eventId: 3 }
    }
  }
  const delegations = {
    accept: vi.fn(async () => ({ ok: true })),
    complete: vi.fn(async () => ({ ok: true })),
    decline: vi.fn(async () => ({ ok: true })),
    fail: vi.fn(async () => ({ ok: true }))
  }
  const stopSession = vi.fn(async () => {})
  let signal: AbortSignal | null = null
  const runner = new SharedGroupBotRunner({
    listBots: () => [makeTestBot({ id: BOT_ID, name: 'Research', agent: 'claude' })],
    getDeviceId: () => 'dev_desktop_1',
    trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [PEER_ID] }),
    withAuth,
    renewBotHost: options.renewBotHost,
    api: {
      listPendingAgentRuns: vi.fn(async () => [{ ...(await completeAgentRun()) }]),
      claimAgentRun,
      heartbeatAgentRun,
      completeAgentRun,
      sendBotReply
    },
    getSessionBinding: async () => 'bot-group-member-1',
    setSessionBinding: async () => undefined,
    readConversationContext: async (conversationId) => ({
      conversationId,
      kind: 'direct',
      title: 'Lin',
      triggerText: 'Check staging health',
      recentMessages: []
    }),
    executeTurn: (input) => {
      signal = input.signal
      return options.executeTurn?.(input) ?? new Promise(() => {})
    },
    ...(options.onTurnFailed ? { onTurnFailed: options.onTurnFailed } : {}),
    botItems,
    delegations,
    stopSession,
    policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' })
  })
  const queued = () =>
    runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: { ...claimed, state: 'queued' }
    })
  return {
    queued,
    heartbeats,
    heartbeatAgentRun,
    claimAgentRun,
    completeAgentRun,
    sendBotReply,
    closed,
    added,
    delegations,
    stopSession,
    runner,
    signal: () => signal
  }
}

describe('a run that ends without an answer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['mention', false],
    ['delegation', true]
  ])('stops a %s run at once when the server ended it', async (_kind, delegation) => {
    const run = scenario({ delegation })
    const done = run.queued()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.signal()?.aborted).toBe(false)

    run.heartbeats.push(runEnded('RUN_CANCELED', 'max_run_age_exceeded'))
    await vi.advanceTimersByTimeAsync(15_000)
    await done

    expect(run.signal()?.aborted).toBe(true)
    expect(run.stopSession).toHaveBeenCalledWith('bot-group-member-1')
    const beats = run.heartbeatAgentRun.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_000)
    expect(run.heartbeatAgentRun).toHaveBeenCalledTimes(beats)
    // The server has settled the run and its delegation: nothing is posted or settled again.
    expect(run.sendBotReply).not.toHaveBeenCalled()
    expect(run.completeAgentRun).not.toHaveBeenCalled()
    expect(run.delegations.decline).not.toHaveBeenCalled()
    expect(run.delegations.fail).not.toHaveBeenCalled()
    if (delegation) {
      expect(run.closed[0]).toEqual(
        expect.arrayContaining(['item_1', 'canceled', 'The bot took too long to finish.'])
      )
    }
  })

  it('claims a run again after its lease lapsed, and leaves the delegation open', async () => {
    const run = scenario({ delegation: true })
    void run.queued()
    await vi.advanceTimersByTimeAsync(1_000)
    run.heartbeats.push(runEnded('INVALID_RUN_LEASE'))
    run.claimAgentRun.mockRejectedValueOnce(runEnded('RUN_ALREADY_CLAIMED'))
    await vi.advanceTimersByTimeAsync(15_000)

    expect(run.signal()?.aborted).toBe(true)
    expect(run.claimAgentRun).toHaveBeenCalledTimes(2)
    expect(run.delegations.decline).not.toHaveBeenCalled()
    expect(run.delegations.fail).not.toHaveBeenCalled()
    expect(run.sendBotReply).not.toHaveBeenCalled()
  })

  it.each([true, false, 'throws'] as const)(
    'renews the host lease of its own waiting bot before claiming the run (renewed: %s)',
    async (outcome) => {
      const renewBotHost = vi.fn(async () => {
        if (outcome === 'throws') {
          throw new TypeError('fetch failed')
        }
        return outcome
      })
      const run = scenario({ renewBotHost })
      const identity = makeClaimedRun().frozen_identity
      const offline = (botId: typeof BOT_ID) =>
        run.runner.handleSyncEvent({
          kind: 'agent_run.offline',
          offline: {
            run_id: RUN_ID,
            conversation_id: identity.conversation_id,
            bot_id: botId,
            owner_account_id: identity.owner_account_id,
            trigger_message_id: null,
            delegation_id: null
          }
        })
      void offline(BotIdSchema.parse('bot_of_someone_else'))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(renewBotHost).not.toHaveBeenCalled()

      void offline(BOT_ID)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(renewBotHost).toHaveBeenCalledExactlyOnceWith(BOT_ID)
      expect(run.claimAgentRun).toHaveBeenCalledTimes(1)
      expect(renewBotHost.mock.invocationCallOrder[0]).toBeLessThan(
        run.claimAgentRun.mock.invocationCallOrder[0]!
      )

      // The run already works here, so there is nothing to renew or claim again.
      void offline(BOT_ID)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(renewBotHost).toHaveBeenCalledTimes(1)
      expect(run.claimAgentRun).toHaveBeenCalledTimes(1)
    }
  )

  it('picks up its own waiting run when the lease from before a restart lapses', async () => {
    const run = scenario({})
    const identity = makeClaimedRun().frozen_identity
    const offline = (botId: typeof BOT_ID) =>
      run.runner.handleSyncEvent({
        kind: 'agent_run.offline',
        offline: {
          run_id: RUN_ID,
          conversation_id: identity.conversation_id,
          bot_id: botId,
          owner_account_id: identity.owner_account_id,
          trigger_message_id: null,
          delegation_id: null
        }
      })
    void offline(BotIdSchema.parse('bot_of_someone_else'))
    void offline(BOT_ID)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.claimAgentRun).toHaveBeenCalledTimes(1)
    expect(run.signal()?.aborted).toBe(false)
    // Told twice while it already works: nothing starts again.
    void offline(BOT_ID)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.claimAgentRun).toHaveBeenCalledTimes(1)
  })

  it('goes on with the Item of an interrupted claim instead of asking the owner twice', async () => {
    const ask = async ({ callbacks }: ExecuteBotTurnInput) => {
      await callbacks.onNeedsOwnerApproval({ question: 'Run a command?' })
      return { replyText: 'Checked.' }
    }
    const first = scenario({ executeTurn: ask })
    await first.queued()
    expect(first.added).toEqual([RUN_ID])

    const again = scenario({
      executeTurn: ask,
      leaseAttempts: 2,
      keptItem: { uid: RUN_ID, open: true }
    })
    await again.queued()
    expect(again.added).toEqual([])
    expect(again.closed).toEqual([expect.arrayContaining([RUN_ID, 'done'])])

    // Closed meanwhile, it is not opened again; and a claim that asks nothing still settles a kept one.
    const settled = scenario({
      executeTurn: ask,
      leaseAttempts: 2,
      keptItem: { uid: RUN_ID, open: false }
    })
    await settled.queued()
    expect(settled.added).toEqual([undefined])
    const quiet = scenario({
      executeTurn: async () => ({ replyText: 'Checked.' }),
      leaseAttempts: 2,
      keptItem: { uid: RUN_ID, open: true }
    })
    await quiet.queued()
    expect(quiet.closed).toEqual([expect.arrayContaining([RUN_ID, 'done'])])
  })

  it('closes the Item of a run stopped while this computer was away', async () => {
    const run = scenario({ keptItem: { uid: RUN_ID, open: true } })
    const identity = makeClaimedRun().frozen_identity
    await run.runner.handleSyncEvent({
      kind: 'agent_run.canceled',
      canceled: {
        run_id: RUN_ID,
        conversation_id: identity.conversation_id,
        bot_id: BOT_ID,
        owner_account_id: identity.owner_account_id,
        trigger_message_id: null,
        delegation_id: null,
        canceled_by_account_id: null,
        canceled_at: null
      }
    })
    expect(run.closed).toEqual([expect.arrayContaining([RUN_ID, 'canceled'])])
  })

  it('lets go of a turn that shows no progress and ignores its abort', async () => {
    const run = scenario()
    const done = run.queued()
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(run.completeAgentRun).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await done
    expect(run.signal()?.aborted).toBe(true)
    expect(run.completeAgentRun).toHaveBeenCalledWith(
      AUTH,
      expect.objectContaining({ runId: RUN_ID, outcome: 'failed', failureCode: 'turn_stalled' })
    )
    const beats = run.heartbeatAgentRun.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_000)
    expect(run.heartbeatAgentRun).toHaveBeenCalledTimes(beats)
  })

  it('keeps the lease while the session is busy, or the owner is asked', async () => {
    const busy = scenario({
      executeTurn: ({ callbacks }) => {
        setInterval(() => callbacks.onAlive?.(), 5_000)
        return new Promise(() => {})
      }
    })
    void busy.queued()
    const waiting = scenario({
      executeTurn: async ({ callbacks }) => {
        await callbacks.onNeedsOwnerApproval({ question: 'Run a command?' })
        return new Promise(() => {})
      }
    })
    void waiting.queued()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(busy.completeAgentRun).not.toHaveBeenCalled()
    expect(waiting.completeAgentRun).not.toHaveBeenCalled()
    busy.runner.dispose()
    waiting.runner.dispose()
  })

  it('records a failed run as failed with its code, then says so without the lease', async () => {
    const run = scenario({
      executeTurn: async () => {
        throw new SharedTurnFailureError('start_timeout')
      }
    })
    await run.queued()
    expect(run.completeAgentRun).toHaveBeenCalledWith(
      AUTH,
      expect.objectContaining({ outcome: 'failed', failureCode: 'start_timeout' })
    )
    const [, reply] = run.sendBotReply.mock.calls[0]!
    expect(reply).toMatchObject({ metadata: { answers_message_id: MSG_ID, error: true } })
    expect(reply).not.toHaveProperty('runId')
    expect(reply).not.toHaveProperty('leaseToken')
    expect(run.completeAgentRun.mock.invocationCallOrder[0]).toBeLessThan(
      run.sendBotReply.mock.invocationCallOrder[0]!
    )
  })

  it.each([
    [true, MEMBER_BOT_FAILURE_REPLY],
    [false, MEMBER_BOT_FAILURE_REPLY_OWNER_UNAWARE]
  ])('names the owner notice only when it was written (%s)', async (written, body) => {
    const run = scenario({
      peer: true,
      executeTurn: async () => {
        throw new Error('broken')
      },
      onTurnFailed: async () => written
    })
    await run.queued()
    expect(run.sendBotReply.mock.calls[0]![1].body).toBe(body)
  })

  it('tells the owner in the Home chat when the server takes no message about their run', async () => {
    const onTurnFailed = vi.fn(async () => true)
    const run = scenario({
      postsRefused: true,
      executeTurn: async () => {
        throw new Error('broken')
      },
      onTurnFailed
    })
    await run.queued()
    expect(onTurnFailed).toHaveBeenCalledTimes(1)
  })
})
