import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InvalidArgumentError, type RpcContext } from '../../core'

const terms = vi.hoisted(() => ({
  open: vi.fn(),
  get: vi.fn(),
  counter: vi.fn(),
  accept: vi.fn(),
  decline: vi.fn(),
  withdraw: vi.fn(),
  approve: vi.fn(),
  getPolicy: vi.fn(),
  setPolicy: vi.fn(),
  listPending: vi.fn(),
  shareResolve: vi.fn()
}))
const grants = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  connect: vi.fn(),
  invoke: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  revoke: vi.fn()
}))
const service = vi.hoisted(() => ({ network: () => ({ terms, grants }) }))
/** Runs while the service is still loading, as it is on a host's first Network call. */
const loading = vi.hoisted((): { service: (() => Promise<void>) | null } => ({ service: null }))

vi.mock('../../../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  isTeamFeatureBlocked: () => false
}))
vi.mock('../../../../ucp/ucp-service-slot', () => ({
  resolveUcpService: async () => {
    await loading.service?.()
    return service
  }
}))
const cloud = vi.hoisted((): { events: NegotiationChanges | null } => ({ events: null }))
vi.mock('../../../../mcp-events/mcp-events-runtime', () => ({
  runtimeCloudEvents: () => cloud.events
}))

import { NegotiationChangedError } from '../../../../ucp/network-negotiation-service'
import { UcpCloudRequestError } from '../../../../ucp/ucp-cloud-client'
import type { NegotiationChanges } from '../../../../ucp/network-negotiation-wait'
import { UcpNotSignedInError } from '../../../../ucp/ucp-service'
import { classifyRuntimeLongPoll } from '../../server/runtime-rpc-long-poll'
import { NETWORK_GRANT_METHODS } from './network-grant-methods'
import { NETWORK_NEGOTIATION_METHODS } from './network-negotiation-methods'

const METHODS = [...NETWORK_NEGOTIATION_METHODS, ...NETWORK_GRANT_METHODS]

function call(name: string, params: unknown, extra: Record<string, unknown> = {}) {
  const method = METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`missing ${name}`)
  }
  const parsed = method.params?.parse(params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only runtime.requireStore and caller from the context.
  const context = {
    runtime: { requireStore: () => ({ getSettings: () => ({}) }) },
    caller: { kind: 'desktop' },
    ...extra
  } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: params were parsed by the method's own schema above.
  const handler = method.handler as unknown as (p: unknown, c: RpcContext) => Promise<unknown>
  return Promise.resolve().then(() => handler(parsed, context))
}

const BOT_SESSION = {
  caller: {
    kind: 'agent-session',
    principalKind: 'bot',
    botId: 'bot-1',
    sessionId: 'sess-1',
    actsFor: 'owner',
    tainted: false
  }
}
const HUB_CLIENT = { caller: { kind: 'mcp-hub' } }
const REF = { resourceId: 'res-1', negotiationId: 'neg-1' }
const PINNED = { ...REF, expectedVersion: 4, termsSha256: 'e'.repeat(64) }
const parse = (name: string, params: unknown) =>
  METHODS.find((entry) => entry.name === name)?.params?.safeParse(params).success

beforeEach(() => {
  vi.clearAllMocks()
  loading.service = null
  terms.open.mockResolvedValue({ negotiation: { state: 'awaiting_signoff' }, created: true })
})

describe('typed negotiation methods', () => {
  it('opens through the one agent call with the price dropped after the schema checked it', async () => {
    await call('network.negotiations.negotiate', {
      action: 'open',
      resourceId: 'res-1',
      terms: { accessMode: 'invoke', quotaRequestsPerDay: 10, priceMinor: 0 }
    })
    expect(terms.open).toHaveBeenCalledWith({
      resourceId: 'res-1',
      terms: { accessMode: 'invoke', quotaRequestsPerDay: 10 }
    })
    expect(() =>
      METHODS.find((m) => m.name === 'network.negotiations.create')?.params?.parse({
        resourceId: 'res-1',
        terms: { accessMode: 'pull', priceMinor: 100 }
      })
    ).toThrow()
  })

  it('keeps approving and declining to the owner window', async () => {
    for (const name of ['network.negotiations.approve', 'network.negotiations.decline']) {
      for (const caller of [BOT_SESSION, HUB_CLIENT, { caller: { kind: 'cli' } }]) {
        await expect(call(name, PINNED, caller)).rejects.toBeInstanceOf(InvalidArgumentError)
      }
    }
    expect(terms.approve).not.toHaveBeenCalled()
    expect(terms.decline).not.toHaveBeenCalled()
    await call('network.negotiations.approve', { ...PINNED, presets: ['day', 'pull_only'] })
    expect(terms.approve).toHaveBeenCalledWith({ ...PINNED, presets: ['day', 'pull_only'] })
    await call('network.negotiations.decline', PINNED)
    expect(terms.decline).toHaveBeenCalledWith(PINNED)
  })

  it('approves only the version and digest the owner saw', async () => {
    const approve = 'network.negotiations.approve'
    expect(parse(approve, PINNED)).toBe(true)
    expect(parse(approve, REF)).toBe(false)
    expect(parse(approve, { ...REF, expectedVersion: 4 })).toBe(false)
    expect(parse(approve, { ...PINNED, termsSha256: 'E'.repeat(64) })).toBe(false)
    expect(parse(approve, { ...PINNED, expectedVersion: -1 })).toBe(false)
    expect(parse('network.negotiations.decline', { ...REF, termsSha256: 'x' })).toBe(false)
    terms.approve.mockRejectedValue(new NegotiationChangedError())
    await expect(call(approve, PINNED)).rejects.toThrow(/changed \(409\)/)
  })

  it('lets automatic approval cover R0 and R1 only', () => {
    const policy = { resourceId: 'res-1', mode: 'auto_within_policy' }
    for (const tier of ['R0', 'R1', null]) {
      expect(parse('network.governance.setPolicy', { ...policy, maxRiskTier: tier })).toBe(true)
    }
    for (const tier of ['R2', 'R3', 'R9']) {
      expect(parse('network.governance.setPolicy', { ...policy, maxRiskTier: tier })).toBe(false)
    }
  })

  it('keeps the governance policy and resuming a grant out of an agent hand', async () => {
    const policy = { resourceId: 'res-1', mode: 'auto_within_policy', dailyQuota: 50 }
    await expect(call('network.governance.setPolicy', policy, BOT_SESSION)).rejects.toBeInstanceOf(
      InvalidArgumentError
    )
    await expect(
      call('network.grants.resume', { grantId: 'grant-1' }, HUB_CLIENT)
    ).rejects.toBeInstanceOf(InvalidArgumentError)
    await call('network.governance.setPolicy', policy)
    expect(terms.setPolicy).toHaveBeenCalledWith('res-1', {
      governance_mode: 'auto_within_policy',
      auto_max_risk_tier: null,
      auto_max_daily_quota: 50,
      auto_allowed_audience: null,
      auto_max_duration_seconds: null
    })
    expect(grants.resume).not.toHaveBeenCalled()
  })

  it('says why the server refused, with its code', async () => {
    terms.accept.mockRejectedValue(new UcpCloudRequestError(409, 'VERSION_CONFLICT', null, 'stale'))
    await expect(call('network.negotiations.accept', REF)).rejects.toThrow(
      /changed \(409\).*VERSION_CONFLICT: stale/
    )
  })
})

describe('waiting for a negotiation', () => {
  const WAIT = 'network.negotiations.wait'
  const pending = { negotiation_id: 'neg-1', version: 4, state: 'awaiting_signoff' }
  const listeners = new Set<() => void>()

  beforeEach(() => {
    listeners.clear()
    terms.get.mockResolvedValue(pending)
    cloud.events = {
      signedIn: new AbortController().signal,
      following: true,
      onNetworkChanged: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  })

  it('answers once the account is told of the change, for an agent too', async () => {
    const answer = call(WAIT, { ...REF, afterVersion: 4 }, BOT_SESSION)
    await vi.waitFor(() => expect(terms.get).toHaveBeenCalledWith(REF, expect.any(AbortSignal)))
    const issued = { ...pending, version: 5, state: 'grant_issued' }
    terms.get.mockResolvedValue(issued)
    for (const listener of listeners) {
      listener()
    }
    await expect(answer).resolves.toEqual({ negotiation: issued, outcome: 'settled' })
    expect(listeners.size).toBe(0)
  })

  it('ends with the time given, or with the caller', async () => {
    await expect(call(WAIT, { ...REF, timeoutMs: 1 })).resolves.toEqual({
      negotiation: pending,
      outcome: 'timeout'
    })
    const caller = new AbortController()
    const left = call(WAIT, REF, { signal: caller.signal })
    await vi.waitFor(() => expect(terms.get).toHaveBeenCalledTimes(2))
    caller.abort()
    await expect(left).resolves.toMatchObject({ outcome: 'timeout' })
    expect(listeners.size).toBe(0)
  })

  it('asks for a sign-in where no account is followed', async () => {
    const signedOut = new UcpNotSignedInError().message
    cloud.events = null
    await expect(call(WAIT, REF)).rejects.toThrow(signedOut)
    expect(terms.get).not.toHaveBeenCalled()
  })

  it('is not for an account that signs in while the service still loads', async () => {
    const asked = new AbortController()
    const next: NegotiationChanges = { ...cloud.events!, signedIn: new AbortController().signal }
    cloud.events = { ...next, signedIn: asked.signal }
    loading.service = async () => {
      asked.abort()
      cloud.events = next
    }
    await expect(call(WAIT, REF)).rejects.toBeInstanceOf(UcpNotSignedInError)
    expect(terms.get).not.toHaveBeenCalled()
  })

  it('is over in time even when the service never loads', async () => {
    loading.service = () => new Promise(() => {})
    await expect(call(WAIT, { ...REF, timeoutMs: 20 })).rejects.toThrow(
      /did not answer in the time/
    )
  })

  it('bounds the time, and counts as a wait and not as a request', () => {
    expect(parse(WAIT, { ...REF, timeoutMs: 30 * 60_000 })).toBe(true)
    for (const timeoutMs of [0, 1.5, 30 * 60_000 + 1]) {
      expect(parse(WAIT, { ...REF, timeoutMs })).toBe(false)
    }
    expect(parse(WAIT, { ...REF, afterVersion: -1 })).toBe(false)
    expect(classifyRuntimeLongPoll({ id: 'x', authToken: 't', method: WAIT })).toBe('ask')
  })
})

describe('grant methods', () => {
  it('connects for a named Bot and pauses through the revoke tool', async () => {
    await call('network.grants.connect', { grantId: 'grant-1', botId: 'bot-9' })
    expect(grants.connect).toHaveBeenCalledWith('grant-1', { kind: 'bot', botId: 'bot-9' })
    await call('network.grants.revoke', { grantId: 'grant-1', mode: 'pause' })
    expect(grants.pause).toHaveBeenCalledWith('grant-1')
    expect(grants.revoke).not.toHaveBeenCalled()
    await call('network.grants.revoke', { grantId: 'grant-1', reason: 'done' })
    expect(grants.revoke).toHaveBeenCalledWith('grant-1', 'done')
  })

  it('reads grants without any write gate', async () => {
    grants.list.mockResolvedValue({ grants: [] })
    await call('network.grants.list', { role: 'granted_to_me' }, BOT_SESSION)
    expect(grants.list).toHaveBeenCalledWith({ role: 'granted_to_me' })
  })
})
