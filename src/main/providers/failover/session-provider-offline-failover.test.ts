import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { publishSystemResume } from '../../power/system-power-lifecycle'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type * as ActionsModule from './session-failover-actions'
import type * as LedgerModule from './provider-limit-ledger'
import type { FailoverHost, MoveSessionResult } from './session-failover-actions'
import { providerLimitLedger } from './provider-limit-ledger'
import { failOverLimitedSession, noteSessionTurnSucceeded } from './session-provider-failover'

const mocks = vi.hoisted(() => {
  const notes: string[] = []
  return {
    provider: 'codex',
    offline: true,
    notes,
    moveSession: vi.fn<(...args: unknown[]) => Promise<MoveSessionResult>>(),
    continueSession: vi.fn(async () => {}),
    chooseFailoverAgent: vi.fn((): string | null => null)
  }
})
vi.mock('./session-failover-actions', async (original) => ({
  ...(await original<typeof ActionsModule>()),
  moveSession: mocks.moveSession,
  continueSession: mocks.continueSession,
  writeFailoverNote: async (_host: unknown, _sessionId: string, _id: string, text: string) => {
    mocks.notes.push(text)
  }
}))
vi.mock('../../bots/bot-provider-failover', () => ({
  readReadyBotAgents: async () => ['codex', 'antigravity']
}))
vi.mock('./failover-agent-choice', () => ({ chooseFailoverAgent: mocks.chooseFailoverAgent }))
vi.mock('../../network/host-network-offline', () => ({
  hostNetworkOffline: async () => mocks.offline
}))
// A ledger of this file's own: the shared test worker keeps one module cache across files.
vi.mock('./provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger() }
})

const NOW = 1_765_300_000_000
const settings = { autoSwitchProviderOnLimit: true }
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: failover reads only the settings from the runtime; every action on it is mocked.
const runtime = {
  requireStore: () => ({ getSettings: () => settings })
} as unknown as KnotportRuntimeService
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: failover reads only the session record from the host; every action on it is mocked.
const host = {
  deps: { store: { getRecord: () => ({ provider: mocks.provider }) } }
} as unknown as FailoverHost
const bot = makeTestBot({ agent: 'codex', chatSessionId: 'home' })
const outage = { text: 'workspace routing discovery failed', kind: 'providerResponseFailed' }
const AGY_NETWORK_SIGN_IN =
  "Antigravity couldn't reach Google to refresh its sign-in (network). Knotport retries when the connection is back."

const fail = (sessionId: string, failureId: string, error: { text: string; kind: string }) =>
  failOverLimitedSession(runtime, host, { sessionId, failureId, error, role: { kind: 'bot', bot } })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
  vi.clearAllMocks()
  mocks.provider = 'codex'
  mocks.offline = true
  mocks.notes.length = 0
  mocks.chooseFailoverAgent.mockImplementation(() => 'antigravity')
  mocks.moveSession.mockImplementation(async (...args: unknown[]) => {
    mocks.provider = String(args[4])
    return { moved: true }
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it('keeps a chat on its agent while the host is offline, however often it fails, and retries once the network is back', async () => {
  const first = await fail('offline-chat', 'offline-1', outage)
  expect(first).toMatchObject({
    kind: 'retrying',
    agent: 'codex',
    attempt: 1,
    retryAt: NOW + 5_000
  })
  // Where one retry would have moved it, the outage still keeps it.
  const second = await fail('offline-chat', 'offline-2', outage)
  expect(second).toMatchObject({ kind: 'retrying', agent: 'codex', attempt: 2 })
  expect(mocks.chooseFailoverAgent).not.toHaveBeenCalled()
  expect(mocks.moveSession).not.toHaveBeenCalled()
  expect(providerLimitLedger.get('codex')).toBeUndefined()
  expect(mocks.notes).toEqual([
    "The network is down, so Codex couldn't respond. Knotport tries again on Codex when the connection is back.",
    "The network is down, so Codex couldn't respond. Knotport tries again on Codex when the connection is back."
  ])

  // Still offline at the 5 s and 15 s checks: nothing is sent.
  await vi.advanceTimersByTimeAsync(20_000)
  expect(mocks.continueSession).not.toHaveBeenCalled()
  mocks.offline = false
  await vi.advanceTimersByTimeAsync(60_000)
  expect(mocks.continueSession).toHaveBeenCalledTimes(1)
  expect(mocks.continueSession).toHaveBeenCalledWith(
    host,
    'offline-chat',
    'Continue where you left off.'
  )
  expect(mocks.provider).toBe('codex')
  noteSessionTurnSucceeded('offline-chat', 'codex')
})

it('retries as soon as the host wakes with the network back, and a turn that ran cancels the wait', async () => {
  await fail('wake-chat', 'wake-1', outage)
  await vi.advanceTimersByTimeAsync(5_000)
  mocks.offline = false
  publishSystemResume()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.continueSession).toHaveBeenCalledTimes(1)

  mocks.offline = true
  await fail('done-chat', 'done-1', outage)
  noteSessionTurnSucceeded('done-chat', 'codex')
  mocks.offline = false
  await vi.advanceTimersByTimeAsync(120_000)
  expect(mocks.continueSession).toHaveBeenCalledTimes(1)
})

it('reads a failover target whose sign-in refresh the network failed as unavailable, never signed out', async () => {
  mocks.offline = false
  mocks.provider = 'antigravity'
  mocks.chooseFailoverAgent.mockImplementation(() => null)
  const unreachable = { text: AGY_NETWORK_SIGN_IN, kind: 'providerUnavailable' }
  expect(await fail('agy-chat', 'agy-1', unreachable)).toMatchObject({
    kind: 'retrying',
    agent: 'antigravity'
  })
  const exhausted = await fail('agy-chat', 'agy-2', unreachable)
  expect(exhausted).toMatchObject({ kind: 'exhausted', agent: 'antigravity' })
  expect(providerLimitLedger.get('antigravity')?.reason).toBe('transient')
  expect(mocks.notes.join('\n')).not.toMatch(/signed in again|Sign in/)
  expect(mocks.notes.at(-1)).toBe(
    'Antigravity was unavailable and no other agent is available to take over. Send a message in a few minutes to try again.'
  )
})
