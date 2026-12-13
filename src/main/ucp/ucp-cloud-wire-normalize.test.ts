import { describe, expect, it } from 'vitest'
import {
  parseCheckoutResponse,
  parseNegotiationResponse,
  parseOrderResponse,
  parseResourceResponse
} from './ucp-cloud-wire-normalize'

describe('ucp-cloud-wire-normalize', () => {
  it('parses flat knotport-server NetworkResourceView and enveloped resource responses', () => {
    const rawResource = {
      resource_id: '0195c000-0000-7000-8000-000000000001',
      owner_kind: 'account',
      owner_account_id: 'acct_seller_1',
      resource_slug: 'tea-shop',
      resource_kind: 'database',
      title: 'Tea Shop',
      summary: 'Small-batch teas',
      tags: ['tea'],
      assigned_bot_ids: [],
      visibility_tier: 'public_discoverable',
      transact_tier: 'verified_ucp_platform',
      settlement_policy: 'owner_approval',
      currency: 'USD',
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: false,
      status: 'active',
      version: 1,
      canonical_uri: 'knotport://seller/tea-shop',
      https_url: 'https://knotport.com/@seller/tea-shop',
      ucp_profile_url: 'https://knotport.com/@seller/tea-shop/.well-known/ucp'
    }

    expect(parseResourceResponse(rawResource).resource_id).toBe(rawResource.resource_id)
    expect(parseResourceResponse({ resource: rawResource }).resource_id).toBe(
      rawResource.resource_id
    )
  })

  it('normalizes flat knotport-server NegotiationView with ucp header and events', () => {
    const result = parseNegotiationResponse({
      ucp: {
        version: '2026-08-25',
        capabilities: {
          'com.knotport.negotiation': [{ version: '2026-08-25' }]
        }
      },
      negotiation_id: '0195c000-0000-7000-8000-000000000010',
      resource_id: '0195c000-0000-7000-8000-000000000001',
      requester_kind: 'knotport_account',
      requester_account_id: 'acct_buyer_1',
      requester_profile_uri: 'https://knotport.com/@buyer/.well-known/ucp',
      requester_display_name: 'Buyer',
      state: 'offer_pending',
      current_round: 1,
      max_rounds: 10,
      currency: 'USD',
      latest_offer_json: { message_text: 'Interested in 2 tins' },
      version: 1,
      expires_at: '2026-12-09T00:00:00Z',
      events: [
        {
          event_id: '0195c000-0000-7000-8000-000000000011',
          negotiation_id: '0195c000-0000-7000-8000-000000000010',
          round_number: 1,
          actor_role: 'buyer',
          event_kind: 'opened',
          proposed_line_items: [
            { item_id: 'sku-tea-01', title: 'Oolong Tea', quantity: 2, unit_price_minor: 2500 }
          ],
          message_text: 'Interested in 2 tins',
          created_at: '2026-12-08T00:00:00Z'
        }
      ]
    })

    expect(result.negotiation.negotiated_ucp_version).toBe('2026-08-25')
    expect(result.negotiation.latest_offer).toEqual({ message_text: 'Interested in 2 tins' })
    expect(result.events).toHaveLength(1)
    expect(result.events[0]?.proposed_line_items[0]).toMatchObject({
      variant_id: 'sku-tea-01',
      quantity: 2,
      unit_price_minor: 2500,
      line_total_minor: 5000,
      currency: 'USD'
    })
  })

  it('normalizes flat knotport-server CheckoutView and nested OrderView', () => {
    const parsed = parseCheckoutResponse({
      ucp: { version: '2026-08-25', capabilities: {} },
      id: 'chk_0195c000',
      resource_id: '0195c000-0000-7000-8000-000000000001',
      status: 'completed',
      settlement_policy: 'owner_approval',
      owner_approval_state: 'approved',
      currency: 'USD',
      line_items: [
        { item_id: 'sku-tea-01', title: 'Oolong Tea', quantity: 2, unit_price_minor: 2500 }
      ],
      buyer: { name: 'Buyer B' },
      fulfillment: { method: 'shipping' },
      totals: [
        { type: 'subtotal', amount: 5000 },
        { type: 'total', amount: 5000 }
      ],
      total_minor: 5000,
      order_id: 'ord_0195c000',
      order: {
        ucp: { version: '2026-08-25', capabilities: {} },
        id: 'ord_0195c000',
        checkout_id: 'chk_0195c000',
        resource_id: '0195c000-0000-7000-8000-000000000001',
        currency: 'USD',
        line_items: [
          { item_id: 'sku-tea-01', title: 'Oolong Tea', quantity: 2, unit_price_minor: 2500 }
        ],
        fulfillment: { method: 'shipping' },
        totals: [{ type: 'total', amount: 5000 }],
        total_minor: 5000,
        payment_handler_id: 'com.knotport.payment.test_mock',
        payment_transaction_ref: 'tx_mock_1',
        settlement_mode: 'owner_approved',
        approved_by_account_id: 'acct_seller_1',
        status: 'confirmed',
        permalink_url: 'https://knotport.com/@seller/tea-shop/orders/ord_0195c000',
        created_at: '2026-12-08T00:00:00Z'
      },
      version: 2,
      expires_at: '2026-12-09T00:00:00Z',
      created_at: '2026-12-08T00:00:00Z',
      updated_at: '2026-12-08T00:00:00Z'
    })

    expect(parsed.checkout.checkout_id).toBe('chk_0195c000')
    expect(parsed.checkout.totals[1]).toEqual({ type: 'total', amount_minor: 5000 })
    expect(parsed.order?.order_id).toBe('ord_0195c000')
    expect(parsed.order?.status).toBe('confirmed')
    expect(parseOrderResponse({ order: parsed.order }).order_id).toBe('ord_0195c000')
  })
})
