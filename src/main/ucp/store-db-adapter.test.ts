import { afterEach, describe, expect, it } from 'vitest'
import {
  StoreDbAdapter,
  StoreDbError,
  catalogSnapshotDigest,
  evaluateSettlementPolicy
} from './store-db-adapter'

function createSeededStore(): StoreDbAdapter {
  const store = new StoreDbAdapter(':memory:')
  store.upsertProduct({
    productId: 'prod_mug',
    handle: 'cobalt-mug',
    title: 'Cobalt Ceramic Mug',
    description: 'Hand-thrown stoneware mug',
    category: 'ceramics'
  })
  store.upsertVariant({
    variantId: 'var_mug_12oz',
    productId: 'prod_mug',
    sku: 'MUG-COBALT-12',
    title: 'Cobalt Blue / 12oz',
    currency: 'USD',
    priceMinor: 2400,
    minNegotiatedMinor: 2000,
    stockAvailable: 10
  })
  store.upsertFulfillmentOption({
    optionId: 'ship_std',
    methodType: 'shipping',
    title: 'Standard Shipping',
    priceMinor: 500,
    currency: 'USD',
    etaMinDays: 3,
    etaMaxDays: 5
  })
  return store
}

describe('StoreDbAdapter', () => {
  let store: StoreDbAdapter | null = null

  afterEach(() => {
    store?.close()
    store = null
  })

  it('prevents overselling across concurrent/competing reservations and supports idempotency', () => {
    store = createSeededStore()
    const now = new Date('2026-12-08T00:00:00.000Z')

    const r1 = store.reserveInventory({
      checkoutId: 'chk_1',
      idempotencyKey: 'idem_1',
      items: [{ variantId: 'var_mug_12oz', quantity: 6 }],
      now
    })
    expect(r1.ok).toBe(true)
    if (!r1.ok) {
      return
    }
    expect(r1.replayed).toBe(false)
    expect(r1.totalMinor).toBe(14400)

    // Exact idempotency replay does not double-reserve
    const r1Replay = store.reserveInventory({
      checkoutId: 'chk_1',
      idempotencyKey: 'idem_1',
      items: [{ variantId: 'var_mug_12oz', quantity: 6 }],
      now
    })
    expect(r1Replay.ok).toBe(true)
    if (r1Replay.ok) {
      expect(r1Replay.replayed).toBe(true)
    }
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(6)

    // Reusing idempotency key with different payload throws IDEMPOTENCY_KEY_REUSED
    expect(() =>
      store!.reserveInventory({
        checkoutId: 'chk_1',
        idempotencyKey: 'idem_1',
        items: [{ variantId: 'var_mug_12oz', quantity: 4 }],
        now
      })
    ).toThrow(StoreDbError)

    // Competing checkout requesting 5 when only 4 remain fails without partial reservation
    const r2 = store.reserveInventory({
      checkoutId: 'chk_2',
      idempotencyKey: 'idem_2',
      items: [{ variantId: 'var_mug_12oz', quantity: 5 }],
      now
    })
    expect(r2).toEqual({
      ok: false,
      errorCode: 'out_of_stock',
      shortages: [{ variantId: 'var_mug_12oz', requested: 5, available: 4 }]
    })
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(6)

    // Competing checkout requesting exact remaining 4 succeeds
    const r3 = store.reserveInventory({
      checkoutId: 'chk_3',
      idempotencyKey: 'idem_3',
      items: [{ variantId: 'var_mug_12oz', quantity: 4 }],
      now
    })
    expect(r3.ok).toBe(true)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(10)
    expect(store.getVariant('var_mug_12oz')?.in_stock).toBe(false)
  })

  it('sweeps expired TTL reservations and rejects commits on expired holds', () => {
    store = createSeededStore()
    const t0 = new Date('2026-12-08T00:00:00.000Z')
    const tAfterExpiry = new Date('2026-12-08T00:20:00.000Z')

    const res = store.reserveInventory({
      checkoutId: 'chk_exp',
      idempotencyKey: 'idem_exp',
      items: [{ variantId: 'var_mug_12oz', quantity: 7 }],
      ttlMs: 15 * 60 * 1000,
      now: t0
    })
    expect(res.ok).toBe(true)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(7)

    // Commit after TTL fails with RESERVATION_EXPIRED and releases stock
    expect(() =>
      store!.commitReservation({
        checkoutId: 'chk_exp',
        idempotencyKey: 'commit_exp',
        buyerRef: { display_name: 'Buyer' },
        fulfillment: { method: 'shipping' },
        paymentHandlerId: 'com.knotport.payment.test_mock',
        paymentTransactionRef: 'tx_1',
        settlementMode: 'auto_accept',
        permalinkUrl: 'https://knotport.com/orders/1',
        now: tAfterExpiry
      })
    ).toThrow(/expired/)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(0)

    // Another reservation followed by explicit expireStaleReservations sweep
    store.reserveInventory({
      checkoutId: 'chk_exp2',
      idempotencyKey: 'idem_exp2',
      items: [{ variantId: 'var_mug_12oz', quantity: 3 }],
      ttlMs: 60_000,
      now: t0
    })
    expect(store.expireStaleReservations(tAfterExpiry)).toBe(1)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(0)
  })

  it('commits reservations atomically, decrements stock, replays idempotently, and releases cleanly', () => {
    store = createSeededStore()
    const now = new Date('2026-12-08T01:00:00.000Z')

    store.reserveInventory({
      checkoutId: 'chk_commit',
      idempotencyKey: 'idem_commit_res',
      items: [{ variantId: 'var_mug_12oz', quantity: 2 }],
      now
    })
    store.reserveInventory({
      checkoutId: 'chk_release',
      idempotencyKey: 'idem_release_res',
      items: [{ variantId: 'var_mug_12oz', quantity: 3 }],
      now
    })
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(5)

    const order = store.commitReservation({
      checkoutId: 'chk_commit',
      idempotencyKey: 'commit_key_1',
      buyerRef: { account_id: 'acc_buyer', display_name: 'Maya' },
      fulfillment: { option_id: 'ship_std' },
      fulfillmentMinor: 500,
      paymentHandlerId: 'com.knotport.payment.test_mock',
      paymentTransactionRef: 'tx_mock_1',
      settlementMode: 'auto_accept',
      permalinkUrl: 'https://knotport.com/g/ceramic-studio/store/orders/1',
      now
    })
    expect(order.total_minor).toBe(5300)
    expect(store.getVariant('var_mug_12oz')?.stock_available).toBe(8)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(3)

    // Idempotent replay returns exact same order without decrementing stock again
    const replayed = store.commitReservation({
      checkoutId: 'chk_commit',
      idempotencyKey: 'commit_key_1',
      buyerRef: { account_id: 'acc_buyer', display_name: 'Maya' },
      fulfillment: { option_id: 'ship_std' },
      fulfillmentMinor: 500,
      paymentHandlerId: 'com.knotport.payment.test_mock',
      paymentTransactionRef: 'tx_mock_1',
      settlementMode: 'auto_accept',
      permalinkUrl: 'https://knotport.com/g/ceramic-studio/store/orders/1',
      now
    })
    expect(replayed.order_id).toBe(order.order_id)
    expect(store.getVariant('var_mug_12oz')?.stock_available).toBe(8)

    expect(store.releaseReservation('chk_release')).toBe(1)
    expect(store.getVariant('var_mug_12oz')?.stock_reserved).toBe(0)
  })

  it('enforces authoritative pricing, price floors, and hides min_negotiated_minor in catalog snapshots', () => {
    store = createSeededStore()
    const now = new Date('2026-12-08T01:00:00.000Z')

    // Without negotiationId, negotiatedUnitPriceMinor is ignored and catalog price (2400) is used
    const catalogOnly = store.reserveInventory({
      checkoutId: 'chk_no_neg',
      idempotencyKey: 'idem_no_neg',
      items: [{ variantId: 'var_mug_12oz', quantity: 2, negotiatedUnitPriceMinor: 100 }],
      now
    })
    expect(catalogOnly.ok).toBe(true)
    if (catalogOnly.ok) {
      expect(catalogOnly.lineItems[0]?.unit_price_minor).toBe(2400)
      expect(catalogOnly.totalMinor).toBe(4800)
    }

    // With negotiationId below price floor (2000), throws BELOW_PRICE_FLOOR
    expect(() =>
      store!.reserveInventory({
        checkoutId: 'chk_below_floor',
        idempotencyKey: 'idem_below_floor',
        negotiationId: 'neg_1',
        items: [{ variantId: 'var_mug_12oz', quantity: 2, negotiatedUnitPriceMinor: 1500 }],
        now
      })
    ).toThrow(/below allowed floor/)

    // With negotiationId at or above floor (2100), succeeds with negotiated price
    const negotiated = store.reserveInventory({
      checkoutId: 'chk_valid_neg',
      idempotencyKey: 'idem_valid_neg',
      negotiationId: 'neg_2',
      items: [{ variantId: 'var_mug_12oz', quantity: 2, negotiatedUnitPriceMinor: 2100 }],
      now
    })
    expect(negotiated.ok).toBe(true)
    if (negotiated.ok) {
      expect(negotiated.lineItems[0]?.unit_price_minor).toBe(2100)
      expect(negotiated.totalMinor).toBe(4200)
    }

    const snapshot = store.exportCatalogSnapshot('res_store_1', now)
    expect(snapshot.signature_status).toBe('unsigned')
    expect(snapshot).not.toHaveProperty('signature')
    const { content_digest: digest, signature_status: _status, ...payload } = snapshot
    expect(digest).toBe(catalogSnapshotDigest(JSON.stringify(payload)))
    expect(store.exportCatalogSnapshot('res_store_1', now).content_digest).toBe(digest)
    expect(JSON.stringify(snapshot)).not.toContain('min_negotiated_minor')
  })

  it('routes settlement policies deterministically', () => {
    expect(evaluateSettlementPolicy({ policy: 'owner_approval', totalMinor: 100 }).mode).toBe(
      'owner_approval'
    )

    expect(evaluateSettlementPolicy({ policy: 'auto_accept', totalMinor: 5000 }).mode).toBe(
      'auto_accept'
    )

    expect(
      evaluateSettlementPolicy({
        policy: 'auto_accept_under_threshold',
        totalMinor: 4800,
        autoAcceptMaxAmount: 5000,
        hasCustomNegotiatedTerms: false
      }).mode
    ).toBe('auto_accept')

    expect(
      evaluateSettlementPolicy({
        policy: 'auto_accept_below_threshold',
        totalMinor: 5100,
        autoAcceptMaxAmount: 5000,
        hasCustomNegotiatedTerms: false
      }).mode
    ).toBe('owner_approval')

    expect(
      evaluateSettlementPolicy({
        policy: 'auto_accept_below_threshold',
        totalMinor: 3000,
        autoAcceptMaxAmount: 5000,
        hasCustomNegotiatedTerms: true
      }).mode
    ).toBe('owner_approval')
  })
})
