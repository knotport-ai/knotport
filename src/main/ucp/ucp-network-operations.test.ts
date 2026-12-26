import { describe, expect, it, vi } from 'vitest'
import type { SyncAuth } from '../people/people-sync-client'
import type { UcpCloudClient } from './ucp-cloud-client'
import {
  createUcpNetworkOperations,
  resolveResourceId,
  toProposedLineItems,
  UcpOperationError,
  type UcpCloudAccess
} from './ucp-network-operations'

const AUTH: SyncAuth = { baseUrl: 'https://api.knotport.test', accessToken: 'secret' }

function accessWith(cloud: Record<string, unknown>): UcpCloudAccess {
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test supplies only the cloud calls the operation under test makes.
    cloud: cloud as unknown as UcpCloudClient,
    resolveAuth: async () => AUTH,
    resolveOptionalAuth: async () => AUTH
  }
}

function operationIdOf(offer: unknown): unknown {
  return offer && typeof offer === 'object' && 'clientOperationId' in offer
    ? offer.clientOperationId
    : undefined
}

const VIEW = { negotiation: { negotiation_id: 'neg_1' }, events: [] }

describe('resolveResourceId', () => {
  it('passes a plain resource ID through without a cloud call', async () => {
    const resolveUri = vi.fn()
    await expect(resolveResourceId(accessWith({ resolveUri }), ' res_1 ')).resolves.toBe('res_1')
    expect(resolveUri).not.toHaveBeenCalled()
  })

  it('resolves a knotport address to its resource ID', async () => {
    const resolveUri = vi.fn(async () => ({ resource: { resource_id: 'res_9' } }))
    await expect(
      resolveResourceId(accessWith({ resolveUri }), 'knotport://u/123456789/menu')
    ).resolves.toBe('res_9')
    expect(resolveUri).toHaveBeenCalledWith(AUTH, expect.stringContaining('menu'), undefined)
  })

  it('rejects a malformed address with an operation error', async () => {
    await expect(resolveResourceId(accessWith({}), 'knotport://')).rejects.toBeInstanceOf(
      UcpOperationError
    )
  })
})

describe('createUcpNetworkOperations', () => {
  it('sends a counter as a buyer offer with proposed lines and a fresh operation ID', async () => {
    const submitNegotiationOffer = vi.fn(async (_auth: unknown, _offer: unknown) => VIEW)
    const network = createUcpNetworkOperations(accessWith({ submitNegotiationOffer }))
    await network.counterNegotiation({
      resource: 'res_1',
      negotiationId: 'neg_1',
      items: [{ variant_id: 'v1', quantity: 2, proposed_unit_price_minor: 900 }],
      message: 'Two for 18?',
      expectedVersion: 3
    })
    await network.counterNegotiation({
      resource: 'res_1',
      negotiationId: 'neg_1',
      items: [{ variant_id: 'v1', quantity: 1 }]
    })
    const [first, second] = submitNegotiationOffer.mock.calls.map(([, offer]) => offer)
    expect(first).toMatchObject({
      resourceId: 'res_1',
      negotiationId: 'neg_1',
      proposedLineItems: [{ item_id: 'v1', title: 'v1', quantity: 2, unit_price_minor: 900 }],
      messageText: 'Two for 18?',
      expectedVersion: 3
    })
    expect(operationIdOf(first)).toEqual(expect.any(String))
    expect(operationIdOf(second)).not.toBe(operationIdOf(first))
  })

  it('accepts and withdraws through their own routes', async () => {
    const acceptNegotiation = vi.fn(async () => VIEW)
    const withdrawNegotiation = vi.fn(async () => VIEW)
    const network = createUcpNetworkOperations(
      accessWith({ acceptNegotiation, withdrawNegotiation })
    )
    await network.acceptNegotiation({ resource: 'res_1', negotiationId: 'neg_1' })
    await network.withdrawNegotiation({ resource: 'res_1', negotiationId: 'neg_1', message: 'No' })
    expect(acceptNegotiation).toHaveBeenCalledWith(
      AUTH,
      expect.objectContaining({ resourceId: 'res_1', negotiationId: 'neg_1' })
    )
    expect(withdrawNegotiation).toHaveBeenCalledWith(
      AUTH,
      expect.objectContaining({ messageText: 'No' })
    )
  })

  it('turns a failed inspect into an operation error', async () => {
    const network = createUcpNetworkOperations(accessWith({}))
    await expect(network.inspect({ address: 'not an address' })).rejects.toBeInstanceOf(
      UcpOperationError
    )
  })

  it('lists and revokes share links for a resource', async () => {
    const listUnlistedTokens = vi.fn(async () => [{ token_id: 'tok_1' }])
    const revokeUnlistedToken = vi.fn(async () => undefined)
    const network = createUcpNetworkOperations(
      accessWith({ listUnlistedTokens, revokeUnlistedToken })
    )
    await expect(network.listShareLinks('res_1')).resolves.toEqual([{ token_id: 'tok_1' }])
    await network.revokeShareLink('res_1', 'tok_1')
    expect(revokeUnlistedToken).toHaveBeenCalledWith(AUTH, 'res_1', 'tok_1')
  })
})

describe('toProposedLineItems', () => {
  it('keeps optional fields only when given', () => {
    expect(toProposedLineItems([{ variant_id: 'v1', quantity: 1, sku: 'MUG' }])).toEqual([
      { item_id: 'v1', title: 'MUG', quantity: 1, sku: 'MUG' }
    ])
  })
})
