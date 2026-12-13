import { afterEach, describe, expect, it } from 'vitest'
import {
  ResourceDataSandboxProxy,
  ResourceSandboxError,
  type UcpAuditRecord
} from './resource-data-sandbox-proxy'
import { StoreDbAdapter } from './store-db-adapter'

function createStore(): StoreDbAdapter {
  const store = new StoreDbAdapter(':memory:')
  store.upsertProduct({
    productId: 'prod_mug',
    handle: 'cobalt-mug',
    title: 'Cobalt Ceramic Mug',
    category: 'ceramics'
  })
  store.upsertVariant({
    variantId: 'var_mug_12oz',
    productId: 'prod_mug',
    sku: 'MUG-12',
    title: '12oz',
    currency: 'USD',
    priceMinor: 2400,
    minNegotiatedMinor: 2000,
    stockAvailable: 20
  })
  return store
}

describe('ResourceDataSandboxProxy', () => {
  let store: StoreDbAdapter | null = null

  afterEach(() => {
    store?.close()
    store = null
  })

  it('enforces resource scope isolation and emits structured audit records', () => {
    store = createStore()
    const audits: UcpAuditRecord[] = []
    const proxy = new ResourceDataSandboxProxy({
      resourceId: 'res_store_A',
      adapter: store,
      settlementPolicy: 'owner_approval',
      onAudit: (record) => audits.push(record)
    })

    // Cross-resource call is rejected
    expect(() => proxy.queryCatalog({ resourceId: 'res_store_B', requesterId: 'buyer_1' })).toThrow(
      ResourceSandboxError
    )
    expect(audits.at(-1)?.outcome).toBe('denied')

    // Scoped call succeeds and emits audit record
    const products = proxy.queryCatalog({ resourceId: 'res_store_A', requesterId: 'buyer_1' })
    expect(products).toHaveLength(1)
    expect(audits.at(-1)?.operation).toBe('catalog_query')
    expect(audits.at(-1)?.outcome).toBe('allowed')
  })

  it('ignores client-supplied unit prices and enforces quantity + concurrent reservation bounds', () => {
    store = createStore()
    const proxy = new ResourceDataSandboxProxy({
      resourceId: 'res_store_A',
      adapter: store,
      settlementPolicy: 'auto_accept',
      maxQuantityPerLine: 5,
      maxConcurrentReservationsPerBuyer: 2
    })
    const caller = { resourceId: 'res_store_A', requesterId: 'buyer_1' }

    // Price integrity: clientUnitPriceMinor=1 is ignored; authoritative catalog price 2400 is used
    const quote = proxy.createQuote(caller, {
      items: [{ variantId: 'var_mug_12oz', quantity: 2, clientUnitPriceMinor: 1 }]
    })
    expect(quote.lineItems[0]?.unit_price_minor).toBe(2400)
    expect(quote.totalMinor).toBe(4800)

    // Quantity bound enforcement
    expect(() =>
      proxy.reserveCheckout(caller, {
        checkoutId: 'chk_big',
        idempotencyKey: 'idem_big',
        items: [{ variantId: 'var_mug_12oz', quantity: 6 }]
      })
    ).toThrow(/between 1 and 5/)

    // Concurrent reservation cap (max 2)
    expect(
      proxy.reserveCheckout(caller, {
        checkoutId: 'chk_1',
        idempotencyKey: 'idem_1',
        items: [{ variantId: 'var_mug_12oz', quantity: 1 }]
      }).ok
    ).toBe(true)
    expect(
      proxy.reserveCheckout(caller, {
        checkoutId: 'chk_2',
        idempotencyKey: 'idem_2',
        items: [{ variantId: 'var_mug_12oz', quantity: 1 }]
      }).ok
    ).toBe(true)
    expect(() =>
      proxy.reserveCheckout(caller, {
        checkoutId: 'chk_3',
        idempotencyKey: 'idem_3',
        items: [{ variantId: 'var_mug_12oz', quantity: 1 }]
      })
    ).toThrow(/exceeded max 2 concurrent reservations/)
  })

  it('routes owner_approval vs auto_accept_under_threshold checkouts correctly', () => {
    store = createStore()
    const proxy = new ResourceDataSandboxProxy({
      resourceId: 'res_store_A',
      adapter: store,
      settlementPolicy: 'auto_accept_under_threshold',
      autoAcceptMaxAmount: 5000
    })
    const caller = { resourceId: 'res_store_A', requesterId: 'buyer_1' }

    // Under threshold (2 * 2400 = 4800 <= 5000) -> auto_accept commits immediately
    const res1 = proxy.reserveCheckout(caller, {
      checkoutId: 'chk_small',
      idempotencyKey: 'idem_small',
      items: [{ variantId: 'var_mug_12oz', quantity: 2 }]
    })
    expect(res1.ok).toBe(true)
    const complete1 = proxy.completeCheckoutMock(caller, {
      checkoutId: 'chk_small',
      idempotencyKey: 'commit_small',
      totalMinor: 4800,
      buyerRef: { display_name: 'Buyer 1' },
      fulfillment: { method: 'pickup' },
      permalinkUrl: 'https://knotport.com/orders/small'
    })
    expect(complete1.status).toBe('completed')
    if (complete1.status === 'completed') {
      expect(complete1.order.settlement_mode).toBe('auto_accept')
    }

    // Over threshold (3 * 2400 = 7200 > 5000) -> escalates to owner_approval
    const res2 = proxy.reserveCheckout(caller, {
      checkoutId: 'chk_large',
      idempotencyKey: 'idem_large',
      items: [{ variantId: 'var_mug_12oz', quantity: 3 }]
    })
    expect(res2.ok).toBe(true)
    const complete2 = proxy.completeCheckoutMock(caller, {
      checkoutId: 'chk_large',
      idempotencyKey: 'commit_large',
      totalMinor: 7200,
      buyerRef: { display_name: 'Buyer 1' },
      fulfillment: { method: 'pickup' },
      permalinkUrl: 'https://knotport.com/orders/large'
    })
    expect(complete2.status).toBe('requires_escalation')
    if (complete2.status === 'requires_escalation') {
      expect(complete2.ownerApprovalState).toBe('pending')
    }

    // Once owner approves, completes as owner_approved
    const approved = proxy.completeCheckoutMock(caller, {
      checkoutId: 'chk_large',
      idempotencyKey: 'commit_large',
      totalMinor: 7200,
      buyerRef: { display_name: 'Buyer 1' },
      fulfillment: { method: 'pickup' },
      permalinkUrl: 'https://knotport.com/orders/large',
      ownerApprovedByAccountId: 'acc_owner'
    })
    expect(approved.status).toBe('completed')
    if (approved.status === 'completed') {
      expect(approved.order.settlement_mode).toBe('owner_approved')
      expect(approved.order.approved_by_account_id).toBe('acc_owner')
    }
  })
})
