// Atomic SQLite inventory reservation, TTL expiry, and release operations.
import { createHash, randomUUID } from 'node:crypto'
import type { CheckoutLineItem } from '../../shared/ucp/ucp-wire'
import type SyncDatabase from '../sqlite/sync-database'
import { computeCheckoutTotals, runImmediateTx, type VariantRow } from './store-db-schema'
import {
  DEFAULT_RESERVATION_TTL_MS,
  StoreDbError,
  type ReserveInventoryInput,
  type ReserveInventoryResult,
  type ReserveInventoryShortage
} from './store-db-types'

type ResQtyRow = { reservation_id: string; variant_id: string; quantity: number }

function hashReservePayload(input: ReserveInventoryInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        checkoutId: input.checkoutId,
        negotiationId: input.negotiationId ?? null,
        items: input.items.map((item) => ({
          variantId: item.variantId,
          quantity: item.quantity,
          negotiatedUnitPriceMinor: item.negotiatedUnitPriceMinor ?? null
        }))
      })
    )
    .digest('hex')
}

export function sweepExpiredReservationsInTx(db: SyncDatabase, nowIso: string): number {
  const expired = db
    .prepare(
      `SELECT reservation_id, variant_id, quantity FROM store_inventory_reservations WHERE expires_at <= ?`
    )
    .all(nowIso) as ResQtyRow[]
  for (const row of expired) {
    db.prepare(
      `UPDATE store_variants SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE variant_id = ?`
    ).run(row.quantity, nowIso, row.variant_id)
  }
  if (expired.length > 0) {
    db.prepare(`DELETE FROM store_inventory_reservations WHERE expires_at <= ?`).run(nowIso)
  }
  return expired.length
}

export function releaseCheckoutInTx(db: SyncDatabase, checkoutId: string, nowIso: string): number {
  const rows = db
    .prepare(
      `SELECT reservation_id, variant_id, quantity FROM store_inventory_reservations WHERE checkout_id = ?`
    )
    .all(checkoutId) as ResQtyRow[]
  for (const row of rows) {
    db.prepare(
      `UPDATE store_variants SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE variant_id = ?`
    ).run(row.quantity, nowIso, row.variant_id)
  }
  if (rows.length > 0) {
    db.prepare(`DELETE FROM store_inventory_reservations WHERE checkout_id = ?`).run(checkoutId)
  }
  return rows.length
}

export function reserveInventoryInDb(
  db: SyncDatabase,
  input: ReserveInventoryInput
): ReserveInventoryResult {
  if (input.items.length === 0) {
    throw new StoreDbError('INVALID_QUANTITY', 'At least one line item is required.')
  }
  const now = input.now ?? new Date()
  const nowIso = now.toISOString()
  const expiresAt =
    input.expiresAt ??
    new Date(now.getTime() + (input.ttlMs ?? DEFAULT_RESERVATION_TTL_MS)).toISOString()
  const requestHash = hashReservePayload(input)

  return runImmediateTx(db, () => {
    sweepExpiredReservationsInTx(db, nowIso)

    const existingIdem = db
      .prepare(
        `SELECT checkout_id, request_hash, response_json FROM store_reservation_idempotency WHERE idempotency_key = ?`
      )
      .get(input.idempotencyKey) as
      | { checkout_id: string; request_hash: string; response_json: string }
      | undefined
    if (existingIdem) {
      if (
        existingIdem.checkout_id !== input.checkoutId ||
        existingIdem.request_hash !== requestHash
      ) {
        throw new StoreDbError(
          'IDEMPOTENCY_KEY_REUSED',
          `Idempotency key "${input.idempotencyKey}" was already used for a different reservation payload.`
        )
      }
      const saved = JSON.parse(existingIdem.response_json) as Extract<
        ReserveInventoryResult,
        { ok: true }
      >
      return { ...saved, replayed: true }
    }

    releaseCheckoutInTx(db, input.checkoutId, nowIso)

    const shortages: ReserveInventoryShortage[] = []
    const resolvedItems: { variant: VariantRow; quantity: number; unitPriceMinor: number }[] = []
    let currency: string | null = null

    for (const reqItem of input.items) {
      if (!Number.isInteger(reqItem.quantity) || reqItem.quantity <= 0) {
        throw new StoreDbError(
          'INVALID_QUANTITY',
          `Quantity for variant "${reqItem.variantId}" must be a positive integer.`
        )
      }
      const variant = db
        .prepare(
          `SELECT variant_id, product_id, sku, title, options_json, currency, price_minor,
                  min_negotiated_minor, quantity_unit_code, quantity_unit_scale, quantity_unit_display,
                  stock_available, stock_reserved, active, updated_at
           FROM store_variants WHERE variant_id = ? AND active = 1`
        )
        .get(reqItem.variantId) as VariantRow | undefined
      if (!variant) {
        throw new StoreDbError(
          'VARIANT_NOT_FOUND',
          `Active variant "${reqItem.variantId}" not found.`
        )
      }
      if (currency === null) {
        currency = variant.currency
      } else if (currency !== variant.currency) {
        throw new StoreDbError(
          'CURRENCY_MISMATCH',
          `Mixed currencies (${currency} vs ${variant.currency}).`
        )
      }

      const freeStock = variant.stock_available - variant.stock_reserved
      if (freeStock < reqItem.quantity) {
        shortages.push({
          variantId: variant.variant_id,
          requested: reqItem.quantity,
          available: Math.max(0, freeStock)
        })
        continue
      }

      let unitPriceMinor = variant.price_minor
      if (input.negotiationId && reqItem.negotiatedUnitPriceMinor !== undefined) {
        if (
          !Number.isInteger(reqItem.negotiatedUnitPriceMinor) ||
          reqItem.negotiatedUnitPriceMinor < 0
        ) {
          throw new StoreDbError('BELOW_PRICE_FLOOR', 'Invalid negotiated unit price.')
        }
        if (
          !input.ownerApprovedOverride &&
          variant.min_negotiated_minor !== null &&
          reqItem.negotiatedUnitPriceMinor < variant.min_negotiated_minor
        ) {
          throw new StoreDbError(
            'BELOW_PRICE_FLOOR',
            `Negotiated price ${reqItem.negotiatedUnitPriceMinor} is below allowed floor for ${variant.variant_id}.`
          )
        }
        unitPriceMinor = reqItem.negotiatedUnitPriceMinor
      }
      resolvedItems.push({ variant, quantity: reqItem.quantity, unitPriceMinor })
    }

    if (shortages.length > 0) {
      return { ok: false, errorCode: 'out_of_stock', shortages }
    }

    const lineItems: CheckoutLineItem[] = []
    for (const item of resolvedItems) {
      db.prepare(
        `INSERT INTO store_inventory_reservations (
          reservation_id, checkout_id, variant_id, quantity, unit_price_minor, negotiation_id, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `res_${randomUUID()}`,
        input.checkoutId,
        item.variant.variant_id,
        item.quantity,
        item.unitPriceMinor,
        input.negotiationId ?? null,
        expiresAt,
        nowIso
      )
      db.prepare(
        `UPDATE store_variants SET stock_reserved = stock_reserved + ?, updated_at = ? WHERE variant_id = ?`
      ).run(item.quantity, nowIso, item.variant.variant_id)

      lineItems.push({
        variant_id: item.variant.variant_id,
        sku: item.variant.sku,
        title: item.variant.title,
        quantity: item.quantity,
        unit_price_minor: item.unitPriceMinor,
        line_total_minor: item.unitPriceMinor * item.quantity,
        currency: item.variant.currency
      })
    }

    const { totals, totalMinor } = computeCheckoutTotals(
      lineItems,
      0,
      input.fulfillmentMinor ?? 0,
      input.taxMinor ?? 0
    )
    const result: Extract<ReserveInventoryResult, { ok: true }> = {
      ok: true,
      checkoutId: input.checkoutId,
      replayed: false,
      currency: currency ?? 'USD',
      lineItems,
      totals,
      totalMinor,
      expiresAt
    }

    db.prepare(
      `INSERT INTO store_reservation_idempotency (
        idempotency_key, checkout_id, request_hash, response_json, created_at
      ) VALUES (?, ?, ?, ?, ?)`
    ).run(input.idempotencyKey, input.checkoutId, requestHash, JSON.stringify(result), nowIso)

    return result
  })
}
