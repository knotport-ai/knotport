import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type * as LedgerModule from './provider-limit-ledger'
import type { FailoverHost, MoveSessionResult } from './session-failover-actions'
import { failOverLimitedSession, noteSessionTurnSucceeded } from './session-provider-failover'

const mocks = vi.hoisted(() => {
  const notes: string[] = []
  return {
    provider: 'claude',
    notes,
    moveSession: vi.fn<(...args: unknown[]) => Promise<MoveSessionResult>>(),
    continueSession: vi.fn(async () => {})
  }
})
vi.mock('./session-failover-actions', () => ({
  moveSession: mocks.moveSession,
  continueSession: mocks.continueSession,
  writeFailoverNote: async (_host: unknown, _sessionId: string, _id: string, text: string) => {
    mocks.notes.push(text)
  },
  moveRefusedNotice: () => 'Move refused',
  exhaustedNotice: () => 'Exhausted'
}))
vi.mock('../../bots/bot-provider-failover', () => ({ readReadyBotAgents: async () => ['codex'] }))
vi.mock('./failover-agent-choice', () => ({ chooseFailoverAgent: () => 'codex' }))
// This host is online, so an outage is the provider's own.
vi.mock('../../network/host-network-offline', () => ({ hostNetworkOffline: async () => false }))
// Failures these turns record stay in a ledger of this file's own: the shared test worker keeps
// one module cache across files, so the process ledger would carry them into other suites.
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
const bot = makeTestBot({ agent: 'claude', chatSessionId: 'home' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.clearAllMocks()
  mocks.provider = 'claude'
  mocks.notes.length = 0
  settings.autoSwitchProviderOnLimit = true
  mocks.moveSession.mockImplementation(async () => {
    mocks.provider = 'codex'
    return { moved: true }
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it("moves a bot's Home chat off an agent whose account must sign in again; a worker keeps its narrower reading", async () => {
  const outcome = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-auth',
    failureId: 'auth-1',
    error: { text: 'Claude is not signed in.', kind: 'notSignedIn' },
    role: { kind: 'bot', bot }
  })
  expect(outcome).toEqual({
    kind: 'switched',
    from: 'claude',
    to: 'codex',
    cause: 'auth',
    notice: 'Switched to Codex (Claude needs to be signed in again)'
  })
  expect(mocks.moveSession).toHaveBeenCalledTimes(1)
  expect(mocks.continueSession).toHaveBeenCalledTimes(1)
  noteSessionTurnSucceeded('home-auth')

  mocks.provider = 'claude'
  const worker = await failOverLimitedSession(runtime, host, {
    sessionId: 'worker-auth',
    failureId: 'auth-2',
    error: { text: 'Claude is not signed in.', kind: 'notSignedIn' },
    role: { kind: 'worker', dispatchIds: ['dispatch-1'] }
  })
  expect(worker).toEqual({ kind: 'not-a-limit' })
  expect(mocks.moveSession).toHaveBeenCalledTimes(1)
})

it('gives an unavailable provider one retry before moving the chat, and an agent that could not start none', async () => {
  const outage = { text: 'Claude was unavailable.', kind: 'providerUnavailable', status: 503 }
  const first = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-outage',
    failureId: 'outage-1',
    error: outage,
    role: { kind: 'bot', bot }
  })
  expect(first).toMatchObject({
    kind: 'retrying',
    agent: 'claude',
    attempt: 1,
    retryAt: NOW + 5_000
  })
  expect(mocks.notes).toEqual([
    'Claude was unavailable. Knotport tries again in 5 s, and moves this chat to another agent if it keeps happening.'
  ])
  expect(mocks.moveSession).not.toHaveBeenCalled()

  const second = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-outage',
    failureId: 'outage-2',
    error: outage,
    role: { kind: 'bot', bot }
  })
  expect(second).toEqual({
    kind: 'switched',
    from: 'claude',
    to: 'codex',
    cause: 'transient',
    notice: 'Switched to Codex (Claude was unavailable)'
  })
  noteSessionTurnSucceeded('home-outage')

  mocks.provider = 'claude'
  const start = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-start',
    failureId: 'start-1',
    error: { text: 'claude could not start', kind: 'cliMissing' },
    role: { kind: 'bot', bot }
  })
  expect(start).toEqual({
    kind: 'switched',
    from: 'claude',
    to: 'codex',
    cause: 'start-failed',
    notice: 'Switched to Codex (Claude could not start)'
  })
  noteSessionTurnSucceeded('home-start')
})

it('leaves a Stop alone and, with failover off, reports the cause without moving anything', async () => {
  const stopped = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-stop',
    failureId: 'stop-1',
    error: { text: 'Bot turn aborted', kind: 'cancelled' },
    role: { kind: 'bot', bot }
  })
  expect(stopped).toEqual({ kind: 'not-a-limit' })

  settings.autoSwitchProviderOnLimit = false
  const off = await failOverLimitedSession(runtime, host, {
    sessionId: 'home-off',
    failureId: 'off-1',
    error: { text: 'spawn claude ENOENT', kind: 'cliMissing' },
    role: { kind: 'bot', bot }
  })
  expect(off).toEqual({ kind: 'off', verdict: { kind: 'start-failed' } })
  expect(mocks.moveSession).not.toHaveBeenCalled()
  expect(mocks.notes).toEqual([])
})
