import { describe, expect, it, vi } from 'vitest'
import type {
  CheckoutSession,
  DiscoveryItem,
  NegotiationSession,
  ResolvedResource,
  UcpProfile
} from '../../shared/ucp/ucp-wire'
import type { SyncAuth } from '../people/people-sync-client'
import {
  BUYER_UCP_TOOL_NAMES,
  KNOTPORT_TEST_MOCK_PAYMENT_HANDLER,
  createBuyerUcpTools
} from './buyer-ucp-tools'
import { UcpCloudRequestError, type UcpCloudClient } from './ucp-cloud-client'

const TEST_AUTH: SyncAuth = {
  baseUrl: 'https://cloud.knotport.test',
  accessToken: 'kp_test_token_123'
}

function makeResolvedResource(overrides: Partial<ResolvedResource> = {}): ResolvedResource {
  return {
    resource: {
      resource_id: 'res_ceramic_store_01',
      owner_kind: 'group',
      owner_account_id: 'acct_owner_1',
      owner_conversation_id: 'conv_group_1',
      resource_slug: 'store',
      resource_kind: 'database',
      title: 'Ceramic Studio Store',
      summary: 'Handcrafted stoneware mugs and bowls',
      category: 'home',
      tags: ['ceramics', 'mugs'],
      assigned_bot_ids: ['bot_store_helper'],
      visibility_tier: 'public_discoverable',
      transact_tier: 'authenticated_knotport',
      settlement_policy: 'owner_approval',
      auto_accept_max_amount: null,
      currency: 'USD',
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: true,
      status: 'active',
      version: 1,
      published_at: '2026-12-08T00:00:00.000Z'
    },
    canonical_uri: 'knotport://group/ceramic-studio/store',
    https_url: 'https://knotport.com/g/ceramic-studio/store',
    ucp_profile_url: 'https://knotport.com/g/ceramic-studio/store/.well-known/ucp',
    host_online: true,
    catalog_edge_cache: null,
    ...overrides
  }
}

function makeBusinessProfile(overrides: Partial<UcpProfile['ucp']> = {}): UcpProfile {
  return {
    ucp: {
      version: '2026-08-25',
      services: {},
      capabilities: {
        'dev.ucp.shopping.checkout': [{ version: '2026-08-25' }],
        'dev.ucp.shopping.catalog': [{ version: '2026-08-25' }],
        'com.knotport.negotiation': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.checkout' }
        ],
        'com.vendor.orphan_ext': [{ version: '2026-08-25', extends: 'com.vendor.missing_parent' }]
      },
      payment_handlers: {
        [KNOTPORT_TEST_MOCK_PAYMENT_HANDLER]: [
          { id: KNOTPORT_TEST_MOCK_PAYMENT_HANDLER, version: '2026-08-25' }
        ]
      },
      ...overrides
    },
    keys: []
  }
}

function makeCloudMock(): UcpCloudClient {
  return {
    publishResource: vi.fn(),
    listResources: vi.fn(),
    getResource: vi.fn(),
    updateResource: vi.fn(),
    archiveResource: vi.fn(),
    verifyCustomDomain: vi.fn(),
    getResourceAnalytics: vi.fn(),
    mintUnlistedToken: vi.fn(),
    listUnlistedTokens: vi.fn(),
    revokeUnlistedToken: vi.fn(),
    discover: vi.fn(),
    resolveUri: vi.fn(),
    negotiateCapabilities: vi.fn(),
    getNegotiation: vi.fn(),
    acceptNegotiation: vi.fn(),
    submitNegotiationOffer: vi.fn(),
    withdrawNegotiation: vi.fn(),
    getCheckout: vi.fn(),
    updateCheckout: vi.fn(),
    completeCheckout: vi.fn(),
    cancelCheckout: vi.fn(),
    approveCheckout: vi.fn(),
    declineCheckout: vi.fn(),
    getOrder: vi.fn(),
    fetchUcpProfile: vi.fn(),
    startNegotiation: vi.fn(),
    createCheckout: vi.fn()
  }
}

describe('buyer-ucp-tools', () => {
  it('registers all four buyer UCP tool definitions', () => {
    const tools = createBuyerUcpTools({
      cloud: makeCloudMock(),
      resolveAuth: async () => TEST_AUTH
    })
    expect(tools.definitions.map((d) => d.name)).toEqual([...BUYER_UCP_TOOL_NAMES])
  })

  it('ucp_discover_resources forwards query and filters to UcpCloudClient.discover', async () => {
    const cloud = makeCloudMock()
    const item: DiscoveryItem = {
      resource_id: 'res_ceramic_store_01',
      canonical_uri: 'knotport://group/ceramic-studio/store',
      https_url: 'https://knotport.com/g/ceramic-studio/store',
      ucp_profile_url: 'https://knotport.com/g/ceramic-studio/store/.well-known/ucp',
      owner_display_name: 'Ceramic Studio',
      resource_kind: 'database',
      title: 'Ceramic Studio Store',
      summary: 'Handcrafted mugs',
      category: 'home',
      tags: ['mugs'],
      capabilities: ['dev.ucp.shopping.checkout'],
      transports: ['rest'],
      currency: 'USD',
      host_online: true
    }
    vi.mocked(cloud.discover).mockResolvedValue([item])

    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH
    })

    const result = await tools.ucp_discover_resources({
      query: 'cobalt mug',
      filters: { kind: 'database', scope: 'public', onlineOnly: true, limit: 10 }
    })

    expect(result).toEqual({ ok: true, items: [item] })
    expect(cloud.discover).toHaveBeenCalledWith(TEST_AUTH, {
      q: 'cobalt mug',
      kind: 'database',
      scope: 'public',
      onlineOnly: true,
      limit: 10
    })
  })

  it('ucp_inspect_resource resolves https:// address, fetches manifest, and intersects capabilities', async () => {
    const cloud = makeCloudMock()
    const resolved = makeResolvedResource()
    const manifest = makeBusinessProfile()
    vi.mocked(cloud.resolveUri).mockResolvedValue(resolved)
    vi.mocked(cloud.fetchUcpProfile).mockResolvedValue(manifest)

    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH
    })

    const result = await tools.ucp_inspect_resource({
      address: 'https://knotport.com/g/ceramic-studio/store'
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(cloud.resolveUri).toHaveBeenCalledWith(
      TEST_AUTH,
      'knotport://group/ceramic-studio/store',
      undefined
    )
    expect(cloud.fetchUcpProfile).toHaveBeenCalledWith(TEST_AUTH, resolved.ucp_profile_url)
    expect(result.intersection.ok).toBe(true)
    if (result.intersection.ok) {
      expect(Object.keys(result.intersection.capabilities)).toEqual(
        expect.arrayContaining([
          'dev.ucp.shopping.checkout',
          'dev.ucp.shopping.catalog',
          'com.knotport.negotiation'
        ])
      )
      expect(result.intersection.capabilities['com.vendor.orphan_ext']).toBeUndefined()
    }
  })

  it('ucp_inspect_resource rejects malformed addresses before hitting the network', async () => {
    const cloud = makeCloudMock()
    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH
    })

    const result = await tools.ucp_inspect_resource({ address: 'ftp://invalid/path' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('UNSUPPORTED_SCHEME')
    }
    expect(cloud.resolveUri).not.toHaveBeenCalled()
  })

  it('ucp_start_negotiation forwards RFC 9421 signed headers and idempotency key', async () => {
    const cloud = makeCloudMock()
    const resolved = makeResolvedResource()
    const negotiation: NegotiationSession = {
      negotiation_id: 'neg_01',
      resource_id: resolved.resource.resource_id,
      conversation_id: null,
      requester_kind: 'knotport_account',
      requester_account_id: 'acct_buyer_1',
      requester_profile_uri: 'https://knotport.com/@buyer/.well-known/ucp',
      requester_display_name: 'Maya',
      negotiated_ucp_version: '2026-08-25',
      active_capabilities: {},
      state: 'offer_pending',
      current_round: 1,
      max_rounds: 10,
      latest_offer: null,
      agreed_terms: null,
      agreed_terms_hash: null,
      checkout_id: null,
      order_id: null,
      version: 1,
      expires_at: '2026-12-09T00:00:00.000Z'
    }
    vi.mocked(cloud.resolveUri).mockResolvedValue(resolved)
    vi.mocked(cloud.startNegotiation).mockResolvedValue({ negotiation, events: [] })

    const signRequest = vi.fn().mockResolvedValue({
      signature: 'sig1=:abc123:',
      'signature-input': 'sig1=("@method" "@path" "content-digest");created=1733600000'
    })

    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH,
      buyerProfileUri: 'https://knotport.com/@buyer/.well-known/ucp',
      signRequest,
      generateIdempotencyKey: () => 'idem_neg_fixed'
    })

    const result = await tools.ucp_start_negotiation({
      address: 'knotport://group/ceramic-studio/store',
      intent: 'Request bulk pricing for 5 cobalt mugs',
      items: [{ variant_id: 'var_cobalt_mug', quantity: 5, proposed_unit_price_minor: 2100 }]
    })

    expect(result.ok).toBe(true)
    expect(signRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/ucp/v1/r/res_ceramic_store_01/negotiations',
        idempotencyKey: 'idem_neg_fixed'
      })
    )
    expect(cloud.startNegotiation).toHaveBeenCalledWith(
      TEST_AUTH,
      'res_ceramic_store_01',
      expect.objectContaining({
        client_operation_id: expect.any(String),
        message_text: 'Request bulk pricing for 5 cobalt mugs',
        proposed_line_items: [
          expect.objectContaining({
            item_id: 'var_cobalt_mug',
            quantity: 5,
            unit_price_minor: 2100
          })
        ]
      }),
      expect.objectContaining({
        'idempotency-key': 'idem_neg_fixed',
        'ucp-agent': 'profile="https://knotport.com/@buyer/.well-known/ucp"',
        'x-ucp-platform-profile': expect.any(String),
        signature: 'sig1=:abc123:',
        'signature-input': 'sig1=("@method" "@path" "content-digest");created=1733600000'
      })
    )
  })

  it('ucp_checkout_create defaults to com.knotport.payment.test_mock and forwards signed headers', async () => {
    const cloud = makeCloudMock()
    const resolved = makeResolvedResource()
    const checkout: CheckoutSession = {
      checkout_id: 'chk_01',
      resource_id: resolved.resource.resource_id,
      negotiation_id: 'neg_01',
      status: 'requires_escalation',
      settlement_policy: 'owner_approval',
      owner_approval_state: 'pending',
      approved_by_account_id: null,
      currency: 'USD',
      line_items: [
        {
          variant_id: 'var_cobalt_mug',
          title: 'Cobalt Mug',
          quantity: 2,
          unit_price_minor: 2400,
          line_total_minor: 4800,
          currency: 'USD'
        }
      ],
      totals: [{ type: 'total', amount_minor: 4800 }],
      total_minor: 4800,
      buyer: null,
      fulfillment: null,
      messages: [],
      payment_handler_id: KNOTPORT_TEST_MOCK_PAYMENT_HANDLER,
      payment_auth_ref: 'auth_mock_01',
      order_id: null,
      continue_url: null,
      expires_at: '2026-12-09T00:00:00.000Z'
    }
    vi.mocked(cloud.resolveUri).mockResolvedValue(resolved)
    vi.mocked(cloud.createCheckout).mockResolvedValue({ checkout, order: null })

    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH,
      generateIdempotencyKey: () => 'idem_chk_fixed'
    })

    const result = await tools.invokeTool('ucp_checkout_create', {
      address: 'knotport://group/ceramic-studio/store',
      negotiationId: 'neg_01',
      lineItems: [{ variant_id: 'var_cobalt_mug', quantity: 2, unit_price_minor: 2400 }]
    })

    expect(result.ok).toBe(true)
    expect(cloud.createCheckout).toHaveBeenCalledWith(
      TEST_AUTH,
      'res_ceramic_store_01',
      expect.objectContaining({
        client_operation_id: expect.any(String),
        negotiation_id: 'neg_01',
        line_items: [
          {
            item_id: 'var_cobalt_mug',
            title: 'var_cobalt_mug',
            quantity: 2,
            unit_price_minor: 2400
          }
        ]
      }),
      expect.objectContaining({
        'idempotency-key': 'idem_chk_fixed',
        'x-ucp-platform-profile': expect.any(String)
      })
    )
  })

  it('returns structured error details when UcpCloudClient throws 503 with retry-after', async () => {
    const cloud = makeCloudMock()
    vi.mocked(cloud.resolveUri).mockRejectedValue(
      new UcpCloudRequestError(503, 'HOST_OFFLINE', 45, 'Seller node is currently offline.')
    )

    const tools = createBuyerUcpTools({
      cloud,
      resolveAuth: async () => TEST_AUTH
    })

    const result = await tools.ucp_checkout_create({
      address: 'knotport://group/ceramic-studio/store',
      lineItems: [{ variant_id: 'var_cobalt_mug', quantity: 1 }]
    })

    expect(result).toEqual({
      ok: false,
      code: 'HOST_OFFLINE',
      message: 'Seller node is currently offline.',
      statusCode: 503,
      retryAfterSeconds: 45
    })
  })
})
