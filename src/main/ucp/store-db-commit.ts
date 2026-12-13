// Atomic SQLite order commit for `StoreDbAdapter`.
import { randomUUID } from 'node:crypto'
import type { CheckoutLineItem, OrderRecord } from '../../shared/ucp/ucp-wire'
import type SyncDatabase from '../sqlite/sync-database'
import { releaseCheckoutInTx } from './store-db-reservations'
import {
  computeCheckoutTotals,
  runImmediateTx,
  toOrderRecord,
  type OrderRow,
  type ReservationRow
} from './store-db-schema'
import { StoreDbError, type CommitReservationInput } from './store-db-types'

export function commitReservationInDb(
  db: SyncDatabase,
  input: CommitReservationInput
): OrderRecord {
  const nowIso = (input.now ?? new Date()).toISOString()
  let expiredError: StoreDbError | null = null

  const order = runImmediateTx(db, (): OrderRecord | null => {
    const existingOrder = db
      .prepare(
        `SELECT order_id, checkout_id, idempotency_key, negotiation_id, buyer_ref_json, currency,
                line_items_json, fulfillment_json, totals_json, total_minor, payment_handler_id,
                payment_transaction_ref, settlement_mode, approved_by_account_id, status,
                permalink_url, created_at, updated_at
         FROM store_orders WHERE idempotency_key = ?`
      )
      .get(input.idempotencyKey) as OrderRow | undefined

    if (existingOrder) {
      if (existingOrder.checkout_id !== input.checkoutId) {
        throw new StoreDbError(
          'IDEMPOTENCY_KEY_REUSED',
          `Idempotency key "${input.idempotencyKey}" already committed checkout "${existingOrder.checkout_id}".`
        )
      }
      return toOrderRecord(existingOrder)
    }

    const reservations = db
      .prepare(
        `SELECT reservation_id, checkout_id, variant_id, quantity, unit_price_minor, negotiation_id, expires_at, created_at
         FROM store_inventory_reservations WHERE checkout_id = ? ORDER BY variant_id ASC`
      )
      .all(input.checkoutId) as ReservationRow[]

    if (reservations.length === 0) {
      throw new StoreDbError(
        'RESERVATION_NOT_FOUND',
        `No active reservation found for checkout "${input.checkoutId}".`
      )
    }
    if (reservations.some((row) => row.expires_at <= nowIso)) {
      releaseCheckoutInTx(db, input.checkoutId, nowIso)
      expiredError = new StoreDbError(
        'RESERVATION_EXPIRED',
        `Reservation for checkout "${input.checkoutId}" has expired.`
      )
      return null
    }

    const lineItems: CheckoutLineItem[] = []
    let currency = 'USD'
    for (const res of reservations) {
      const variant = db
        .prepare(
          `SELECT variant_id, sku, title, currency, stock_available, stock_reserved
           FROM store_variants WHERE variant_id = ?`
        )
        .get(res.variant_id) as
        | {
            variant_id: string
            sku: string
            title: string
            currency: string
            stock_available: number
            stock_reserved: number
          }
        | undefined
      if (
        !variant ||
        variant.stock_available < res.quantity ||
        variant.stock_reserved < res.quantity
      ) {
        throw new StoreDbError(
          'OUT_OF_STOCK',
          `Insufficient stock to commit variant "${res.variant_id}".`
        )
      }
      currency = variant.currency
      db.prepare(
        `UPDATE store_variants
         SET stock_available = stock_available - ?, stock_reserved = stock_reserved - ?, updated_at = ?
         WHERE variant_id = ?`
      ).run(res.quantity, res.quantity, nowIso, res.variant_id)

      lineItems.push({
        variant_id: variant.variant_id,
        sku: variant.sku,
        title: variant.title,
        quantity: res.quantity,
        unit_price_minor: res.unit_price_minor,
        line_total_minor: res.unit_price_minor * res.quantity,
        currency: variant.currency
      })
    }

    db.prepare(`DELETE FROM store_inventory_reservations WHERE checkout_id = ?`).run(
      input.checkoutId
    )

    const { totals, totalMinor } = computeCheckoutTotals(
      lineItems,
      0,
      input.fulfillmentMinor ?? 0,
      input.taxMinor ?? 0
    )
    const created: OrderRecord = {
      order_id: `ord_${randomUUID()}`,
      checkout_id: input.checkoutId,
      idempotency_key: input.idempotencyKey,
      negotiation_id: input.negotiationId ?? reservations[0]?.negotiation_id ?? null,
      buyer_ref: { ...input.buyerRef },
      currency,
      line_items: lineItems,
      fulfillment: { ...input.fulfillment },
      totals,
      total_minor: totalMinor,
      payment_handler_id: input.paymentHandlerId,
      payment_transaction_ref: input.paymentTransactionRef,
      settlement_mode: input.settlementMode,
      approved_by_account_id: input.approvedByAccountId ?? null,
      status: 'confirmed',
      permalink_url: input.permalinkUrl,
      created_at: nowIso,
      updated_at: nowIso
    }

    db.prepare(
      `INSERT INTO store_orders (
        order_id, checkout_id, idempotency_key, negotiation_id, buyer_ref_json, currency,
        line_items_json, fulfillment_json, totals_json, total_minor, payment_handler_id,
        payment_transaction_ref, settlement_mode, approved_by_account_id, status,
        permalink_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      created.order_id,
      created.checkout_id,
      created.idempotency_key,
      created.negotiation_id,
      JSON.stringify(created.buyer_ref),
      created.currency,
      JSON.stringify(created.line_items),
      JSON.stringify(created.fulfillment),
      JSON.stringify(created.totals),
      created.total_minor,
      created.payment_handler_id,
      created.payment_transaction_ref,
      created.settlement_mode,
      created.approved_by_account_id,
      created.status,
      created.permalink_url,
      created.created_at,
      created.updated_at
    )
    db.prepare(
      `INSERT INTO store_order_events (event_id, order_id, event_type, payload_json, created_at)
       VALUES (?, ?, 'created', ?, ?)`
    ).run(
      `evt_${randomUUID()}`,
      created.order_id,
      JSON.stringify({
        checkout_id: created.checkout_id,
        total_minor: created.total_minor,
        settlement_mode: created.settlement_mode
      }),
      nowIso
    )
    return created
  })

  if (expiredError) {
    throw expiredError
  }
  return order!
}
