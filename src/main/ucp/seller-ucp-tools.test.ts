import { describe, expect, it, vi } from 'vitest'
import type { NetworkResource } from '../../shared/ucp/ucp-wire'
import { publishResourceFromAgent } from './seller-ucp-tools'

function makeResource(overrides: Partial<NetworkResource> = {}): NetworkResource {
  return {
    resource_id: 'res_agent_01',
    owner_kind: 'account',
    owner_account_id: 'acct_shu_01',
    owner_conversation_id: null,
    resource_slug: 'ceramic-store',
    resource_kind: 'service',
    title: 'Ceramic Store',
    summary: '',
    category: null,
    tags: [],
    assigned_bot_ids: [],
    visibility_tier: 'public_discoverable',
    transact_tier: 'authenticated_knotport',
    settlement_policy: 'owner_approval',
    auto_accept_max_amount: null,
    currency: 'USD',
    payment_mode: 'test_mock',
    catalog_edge_cache_enabled: false,
    status: 'active',
    version: 1,
    published_at: '2026-12-08T00:00:00.000Z',
    ...overrides
  }
}

describe('publishResourceFromAgent', () => {
  it('infers title, slug, and resource kind from localPath and normalizes aliases', async () => {
    const publishResource = vi.fn().mockResolvedValue({
      resource: makeResource({
        visibility_tier: 'contacts',
        settlement_policy: 'auto_accept_below_threshold',
        auto_accept_max_amount: 5000
      }),
      binding: {
        resourceId: 'res_agent_01',
        ownerScope: 'account',
        localKind: 'service',
        localPathOrDsn: '/data/ceramic-store.sqlite',
        schemaAdapter: 'canonical_store_sqlite',
        assignedBotId: null,
        readOnlyCacheEnabled: false,
        updatedAt: '2026-12-08T00:00:00.000Z'
      }
    })

    const result = await publishResourceFromAgent(
      { publishResource },
      {
        localPath: '/data/ceramic-store.sqlite',
        visibility: 'contacts_only',
        settlement: 'auto_accept_under_threshold',
        autoAcceptMaxAmountMinor: 5000
      },
      { defaultOwnerHandle: 'shu', generateOperationId: () => 'op_fixed_1' }
    )

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(publishResource).toHaveBeenCalledWith(
      expect.objectContaining({
        owner_kind: 'account',
        client_operation_id: 'op_fixed_1',
        resource_slug: 'ceramic-store',
        resource_kind: 'service',
        title: 'Ceramic Store',
        visibility_tier: 'contacts',
        settlement_policy: 'auto_accept_below_threshold',
        auto_accept_max_amount: 5000,
        localPathOrDsn: '/data/ceramic-store.sqlite',
        metadata: expect.objectContaining({
          publishCategory: 'service',
          serviceType: 'store',
          deliveryInterfaces: ['ucp', 'mcp', 'skill']
        })
      })
    )
    expect(result.canonicalUri).toBe('knotport://shu/ceramic-store')
    expect(result.httpsUrl).toBe('https://knotport.com/@shu/ceramic-store')
  })

  it('generates a bare RFC 4122 UUID client_operation_id by default', async () => {
    const publishResource = vi.fn().mockResolvedValue({
      resource: makeResource(),
      binding: null
    })

    const result = await publishResourceFromAgent(
      { publishResource },
      { title: 'Ceramic Store', slug: 'ceramic-store' }
    )

    expect(result.ok).toBe(true)
    expect(publishResource).toHaveBeenCalledWith(
      expect.objectContaining({
        client_operation_id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        )
      })
    )
  })

  it('rejects invalid input without localPath or title and rejects reserved slugs', async () => {
    const publishResource = vi.fn()

    const missingBoth = await publishResourceFromAgent({ publishResource }, {})
    expect(missingBoth.ok).toBe(false)
    if (!missingBoth.ok) {
      expect(missingBoth.code).toBe('INVALID_ARGUMENTS')
    }

    const reservedSlug = await publishResourceFromAgent(
      { publishResource },
      { title: 'My Bots', slug: 'bots' }
    )
    expect(reservedSlug.ok).toBe(false)
    if (!reservedSlug.ok) {
      expect(reservedSlug.code).toBe('INVALID_SLUG')
    }
    expect(publishResource).not.toHaveBeenCalled()
  })
})
