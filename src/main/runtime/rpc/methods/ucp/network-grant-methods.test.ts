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

vi.mock('../../../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  isTeamFeatureBlocked: () => false
}))
vi.mock('../../../../ucp/ucp-service-slot', () => ({ resolveUcpService: async () => service }))

import { NegotiationChangedError } from '../../../../ucp/network-negotiation-service'
import { UcpCloudRequestError } from '../../../../ucp/ucp-cloud-client'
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
