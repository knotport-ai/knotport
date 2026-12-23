import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { makeTestBot } from '../bot.test-fixture'
import { createKnotportRuntimeBotAdapter } from './desktop-bot-runtime-adapter'
import {
  BOT_ID,
  DM_CONV_ID,
  MSG_ID,
  makeClaimedRun
} from './desktop-shared-group-bot-runner.test-fixture'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { TURN_START_TIMEOUT_MS, TURN_WORK_DEADLINE_MS } from './shared-turn-watchdog'

const fake = vi.hoisted(() => {
  const chat: unknown = null
  return {
    chat,
    sendAgentTurn: vi.fn(),
    ensureSession: vi.fn(async () => {}),
    stopChat: vi.fn(async () => ({ outcome: 'accepted' })),
    endedTurn: vi.fn(async (): Promise<unknown> => ({})),
    disposition: 'unrelated'
  }
})

vi.mock('../../external-conversations/external-conversation-chat', async (original) => ({
  ...(await original<object>()),
  runtimeChatHost: () => ({
    current: () => fake.chat,
    ensure: async () => fake.chat,
    onChanged: () => () => {}
  }),
  stopChat: fake.stopChat
}))
vi.mock('../../external-conversations/external-conversation-ended-turn', () => ({
  endedTurn: fake.endedTurn
}))
vi.mock('../../runtime/orchestration/turn-delivery/send-agent-turn', () => ({
  sendAgentTurn: fake.sendAgentTurn
}))
vi.mock('./people-turn-delivery', () => ({
  peopleTurnIntent: async () => ({}),
  peopleCompletion: async () => fake.disposition
}))
vi.mock('./desktop-bot-shared-turn', async (original) => ({
  ...(await original<object>()),
  ensureSharedBotTurnSession: fake.ensureSession
}))

const SEND = { clientMessageId: 'message-1', commandFingerprint: 'print-1' }

type Work = { activeTurn: object | null; actionablePrompts: object[] }
type HostState = { work: Work; submissions: object[]; emit: (event: unknown) => void }

function host() {
  const state: HostState = {
    work: { activeTurn: null, actionablePrompts: [] },
    submissions: [],
    emit: () => {}
  }
  const queuedMessageDelete = vi.fn(async () => ({ ok: true }))
  fake.chat = {
    deps: { store: { getConversation: () => ({ currentFence: 1 }) } },
    publishedWork: () => state.work,
    currentWork: async () => ({ actionablePrompts: () => [], scope: {} }),
    journalReads: async () => ({
      queue: async () => ({ kind: 'get', card: null }),
      operationWindow: async () => ({
        snapshot: {
          items: [],
          submissions: state.submissions,
          cursor: { epoch: 'epoch', sequence: 5 }
        }
      })
    }),
    subscribeTurnCompletions: (subscription: { emit: (event: unknown) => void }) => {
      state.emit = subscription.emit
      return () => {}
    },
    queuedMessageDelete
  }
  return { state, queuedMessageDelete }
}

function startTurn(signal: AbortSignal = new AbortController().signal) {
  const runtime = {
    agentTransitions: { subscribe: () => () => {}, latestRow: () => null }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the adapter's other runtime calls are mocked above.
  const adapter = createKnotportRuntimeBotAdapter(runtime as unknown as KnotportRuntimeService)
  const onAlive = vi.fn()
  const turn = adapter.runTurn({
    bot: makeTestBot({ id: BOT_ID, name: 'Research', agent: 'claude' }),
    sessionId: 'bot-group-member-1',
    conversationId: DM_CONV_ID,
    conversationKind: 'direct',
    triggerMessageId: MSG_ID,
    runId: 'run-1',
    prompt: 'Check staging',
    policy: resolveTurnToolPolicy(makeClaimedRun().frozen_identity),
    signal,
    callbacks: {
      onStepEvent: vi.fn(),
      onNeedsOwnerApproval: vi.fn(async () => {}),
      onWaiting: vi.fn(async () => {}),
      onResumedWorking: vi.fn(async () => {}),
      onAlive
    }
  })
  const result = turn.then(
    (value) => ({ ok: true as const, value }),
    (error: Error & { failureCode?: string; kind?: string }) => ({ ok: false as const, error })
  )
  return { result, onAlive }
}

describe('createKnotportRuntimeBotAdapter runTurn', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fake.sendAgentTurn
      .mockReset()
      .mockResolvedValue({ kind: 'sent', ...SEND, submission: undefined })
    fake.ensureSession.mockReset().mockResolvedValue()
    fake.stopChat.mockClear()
    fake.endedTurn.mockReset().mockResolvedValue({})
    fake.disposition = 'unrelated'
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fails a message the agent took and then rejected without a turn', async () => {
    const { state } = host()
    state.submissions = [{ clientMessageId: 'message-1', dispatchState: 'pending' }]
    const { result } = startTurn()
    await vi.advanceTimersByTimeAsync(6_000)
    state.submissions = [
      {
        clientMessageId: 'message-1',
        dispatchState: 'rejected',
        reason: null,
        rejection: { kind: 'providerStartFailed' }
      }
    ]
    await vi.advanceTimersByTimeAsync(6_000)
    expect(await result).toMatchObject({ ok: false, error: { kind: 'providerStartFailed' } })
  })

  it.each(['unrelated', 'missing turn'])(
    'reads what became of the message when a turn ends as %s',
    async (kind) => {
      const { state } = host()
      state.submissions = [{ clientMessageId: 'message-1', dispatchState: 'pending' }]
      fake.endedTurn.mockResolvedValue(kind === 'unrelated' ? { turnItemId: 'turn-1' } : {})
      const { result } = startTurn()
      await vi.advanceTimersByTimeAsync(0)
      state.submissions = [
        {
          clientMessageId: 'message-1',
          dispatchState: 'rejected',
          reason: null,
          rejection: { kind: 'providerStartFailed' }
        }
      ]
      state.emit({
        type: 'completion',
        completion: { sessionId: 'bot-group-member-1', outcome: 'failure', turnId: 'other' }
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(await result).toMatchObject({ ok: false, error: { kind: 'providerStartFailed' } })
    }
  )

  it('gives up on an agent that never starts, and takes its waiting message back', async () => {
    const { state, queuedMessageDelete } = host()
    state.submissions = [{ clientMessageId: 'message-1', dispatchState: 'pending' }]
    fake.sendAgentTurn.mockResolvedValue({ kind: 'queued', ...SEND, queued: {} })
    const { result } = startTurn()
    await vi.advanceTimersByTimeAsync(TURN_START_TIMEOUT_MS + 5_000)
    expect(await result).toMatchObject({
      ok: false,
      error: { failureCode: 'start_timeout', kind: 'providerStartFailed' }
    })
    expect(queuedMessageDelete).toHaveBeenCalledTimes(1)
  })

  it.each(['session start', 'send'])('is not held by a %s that hangs', async (stage) => {
    host()
    const hang = () => new Promise<never>(() => {})
    if (stage === 'send') {
      fake.sendAgentTurn.mockImplementation(hang)
    } else {
      fake.ensureSession.mockImplementation(hang)
    }
    const { result } = startTurn()
    await vi.advanceTimersByTimeAsync(TURN_START_TIMEOUT_MS + 5_000)
    expect(await result).toMatchObject({ ok: false, error: { failureCode: 'start_timeout' } })
  })

  it('waits behind another running turn, then ends a turn that outlasts its deadline', async () => {
    const { state } = host()
    state.submissions = [{ clientMessageId: 'message-1', dispatchState: 'pending' }]
    state.work = { activeTurn: {}, actionablePrompts: [] }
    const { result, onAlive } = startTurn()
    let ended = false
    void result.then(() => (ended = true))
    await vi.advanceTimersByTimeAsync(TURN_WORK_DEADLINE_MS - 10_000)
    expect(ended).toBe(false)
    expect(onAlive).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await result).toMatchObject({
      ok: false,
      error: { failureCode: 'max_run_age_exceeded' }
    })
    expect(fake.stopChat).toHaveBeenCalled()
  })

  it('still answers with the turn its message opened', async () => {
    const { state } = host()
    state.work = { activeTurn: {}, actionablePrompts: [] }
    fake.disposition = 'reply'
    fake.endedTurn.mockResolvedValue({ turnItemId: 'turn-1', turnBotProse: 'Green.' })
    const { result } = startTurn()
    await vi.advanceTimersByTimeAsync(0)
    state.emit({
      type: 'completion',
      completion: { sessionId: 'bot-group-member-1', outcome: 'success', turnId: 'turn-1' }
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(await result).toEqual({ ok: true, value: { replyText: 'Green.' } })
  })

  it('gives up on a message that left the queue before the agent took it', async () => {
    host()
    const { result } = startTurn()
    await vi.advanceTimersByTimeAsync(11_000)
    expect(await result).toMatchObject({ ok: false, error: { failureCode: 'message_not_taken' } })
  })

  it('settles at once when aborted', async () => {
    host()
    const controller = new AbortController()
    const { result } = startTurn(controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    expect(await result).toMatchObject({ ok: false, error: { message: 'Bot turn aborted' } })
  })
})
