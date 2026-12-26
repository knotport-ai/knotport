import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { HANDLER_GROUPS } from '../dispatch/handler-group-manifest'
import type { HandlerContext } from '../dispatch/dispatch'
import { COMMAND_SPECS } from '../specs'
import { NETWORK_HANDLERS } from './network'
import { parseNegotiationItems } from './network-negotiate'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

function run(argv: string[], result: unknown = {}) {
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  const call = vi.fn().mockResolvedValue({ ok: true, result })
  const handler = NETWORK_HANDLERS[parsed.commandPath.join(' ')]
  if (!handler) {
    throw new Error(`no handler for ${parsed.commandPath.join(' ')}`)
  }
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  return {
    call,
    done: handler({
      flags: parsed.flags,
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: true
    })
  }
}

const VIEW = {
  negotiation: {
    negotiation_id: 'neg_01',
    resource_id: 'res_01',
    state: 'open',
    current_round: 1,
    max_rounds: 10,
    version: 2,
    expires_at: '2027-01-01T00:00:00Z',
    checkout_id: null,
    order_id: null
  },
  events: []
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('parseNegotiationItems', () => {
  it('reads variant, quantity and a major-unit price', () => {
    expect(parseNegotiationItems('mug-blue:2:18.50,plate', 'usd')).toEqual([
      { variant_id: 'mug-blue', quantity: 2, proposed_unit_price_minor: 1850, currency: 'USD' },
      { variant_id: 'plate', quantity: 1, currency: 'USD' }
    ])
  })

  it('rejects a malformed entry and missing items', () => {
    expect(() => parseNegotiationItems('mug:0')).toThrow(/Invalid --items/)
    expect(() => parseNegotiationItems('mug:two')).toThrow(/Invalid --items/)
    expect(() => parseNegotiationItems(undefined)).toThrow(/Missing --items/)
  })
})

describe('knotport network negotiate', () => {
  it('starts a negotiation by address with parsed items', async () => {
    const { call, done } = run(
      [
        'network',
        'negotiate',
        'start',
        'knotport://u/123456789/ceramic-store',
        '--intent',
        'Two blue mugs',
        '--items',
        'mug-blue:2:18'
      ],
      VIEW
    )
    await done
    expect(call).toHaveBeenCalledWith('ucp.negotiations.start', {
      address: 'knotport://u/123456789/ceramic-store',
      intent: 'Two blue mugs',
      items: [{ variant_id: 'mug-blue', quantity: 2, proposed_unit_price_minor: 1800 }]
    })
  })

  it('counters, accepts and withdraws with the expected version', async () => {
    const counter = run(
      [
        'network',
        'negotiate',
        'counter',
        'res_01',
        '--negotiation',
        'neg_01',
        '--items',
        'mug-blue:2:16',
        '--expected-version',
        '2'
      ],
      VIEW
    )
    await counter.done
    expect(counter.call).toHaveBeenCalledWith('ucp.negotiations.counter', {
      resource: 'res_01',
      negotiationId: 'neg_01',
      items: [{ variant_id: 'mug-blue', quantity: 2, proposed_unit_price_minor: 1600 }],
      expectedVersion: 2
    })
    for (const [verb, method] of [
      ['accept', 'ucp.negotiations.accept'],
      ['withdraw', 'ucp.negotiations.withdraw'],
      ['status', 'ucp.negotiations.get']
    ] as const) {
      const step = run(['network', 'negotiate', verb, 'res_01', '--negotiation', 'neg_01'], VIEW)
      await step.done
      expect(step.call).toHaveBeenCalledWith(method, {
        resource: 'res_01',
        negotiationId: 'neg_01'
      })
    }
  })

  it('refuses writes from a confined non-owner session', async () => {
    vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'bot-group-member-123-confined-abcdef012345')
    const { call, done } = run(
      ['network', 'negotiate', 'accept', 'res_01', '--negotiation', 'neg_01'],
      VIEW
    )
    await expect(done).rejects.toThrow(/confined non-owner/i)
    expect(call).not.toHaveBeenCalled()
  })
})

describe('knotport network share-link and update', () => {
  it('creates, lists and revokes share links', async () => {
    const create = run(
      [
        'network',
        'share-link',
        'create',
        'res_01',
        '--label',
        'Friends',
        '--can-negotiate',
        '--expires-days',
        '7'
      ],
      { token_id: 'tok_1', share_uri: 'knotport://x', share_https_url: 'https://x.test' }
    )
    await create.done
    expect(create.call).toHaveBeenCalledWith('ucp.resources.tokens.create', {
      resourceId: 'res_01',
      label: 'Friends',
      canNegotiate: true,
      canOrder: false,
      expiresInDays: 7
    })
    const list = run(['network', 'share-link', 'list', 'res_01'], [])
    await list.done
    expect(list.call).toHaveBeenCalledWith('ucp.resources.tokens.list', { resourceId: 'res_01' })
    const revoke = run(['network', 'share-link', 'revoke', 'res_01', 'tok_1'], {
      revoked: true,
      tokenId: 'tok_1'
    })
    await revoke.done
    expect(revoke.call).toHaveBeenCalledWith('ucp.resources.tokens.revoke', {
      resourceId: 'res_01',
      tokenId: 'tok_1'
    })
  })

  it('updates only the fields given', async () => {
    const { call, done } = run(
      ['network', 'update', 'res_01', '--visibility', 'private', '--title', 'Studio'],
      { resource_id: 'res_01', title: 'Studio', visibility_tier: 'private' }
    )
    await done
    expect(call).toHaveBeenCalledWith('ucp.resources.update', {
      resourceId: 'res_01',
      patch: { title: 'Studio', visibility_tier: 'private' }
    })
    await expect(run(['network', 'update', 'res_01']).done).rejects.toThrow(/Nothing to update/)
  })

  it('reads the manifest through inspect and filters discovery by capability', async () => {
    const inspect = run(
      ['network', 'inspect', 'knotport://u/123456789/menu', '--manifest', '--capability', 'x.y'],
      {
        canonicalUri: 'knotport://u/123456789/menu',
        httpsUrl: 'https://knotport.test/menu',
        manifest: { ucp: { version: '2026-08-25', capabilities: {} } },
        intersection: {}
      }
    )
    await inspect.done
    expect(inspect.call).toHaveBeenCalledWith('ucp.resources.inspect', {
      address: 'knotport://u/123456789/menu',
      requiredCapability: 'x.y'
    })
    const search = run(['network', 'search', '--capability', 'dev.ucp.shopping.checkout'], [])
    await search.done
    expect(search.call).toHaveBeenCalledWith('ucp.resources.discover', {
      capability: 'dev.ucp.shopping.checkout'
    })
  })

  it('routes every network command to the network handler group', () => {
    const group = HANDLER_GROUPS.find((entry) => entry.name === 'network')
    expect(new Set(group?.keys)).toEqual(new Set(Object.keys(NETWORK_HANDLERS)))
  })
})
