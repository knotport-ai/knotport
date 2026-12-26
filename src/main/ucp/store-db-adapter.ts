// Canonical SQLite-backed Store Database Adapter (`StoreDbAdapter`) for personal-node UCP
// commerce: strictly parameterized catalog reads, atomic inventory reservations, and order commits.
import { assertNoLocalPathExposure } from '../../shared/ucp/ucp-address'
import type {
  CatalogProductMedia,
  CatalogSnapshot,
  OrderRecord,
  StoreFulfillmentOption,
  StoreProductPublic,
  StoreVariantPublic
} from '../../shared/ucp/ucp-wire'
import SyncDatabase from '../sqlite/sync-database'
import { commitReservationInDb } from './store-db-commit'
import { catalogSnapshotDigest } from './store-db-types'
import {
  releaseCheckoutInTx,
  reserveInventoryInDb,
  sweepExpiredReservationsInTx
} from './store-db-reservations'
import {
  STORE_DB_SCHEMA_SQL,
  parseJsonSafe,
  runImmediateTx,
  toOrderRecord,
  toPublicVariant,
  type FulfillmentRow,
  type OrderRow,
  type ProductRow,
  type VariantRow
} from './store-db-schema'
import type {
  CommitReservationInput,
  ListProductsQuery,
  ReserveInventoryInput,
  ReserveInventoryResult,
  UpsertFulfillmentOptionInput,
  UpsertStoreProductInput,
  UpsertStoreVariantInput
} from './store-db-types'

export * from './store-db-types'

export class StoreDbAdapter {
  private readonly db: SyncDatabase
  private readonly ownsDb: boolean

  constructor(source: string | SyncDatabase) {
    if (typeof source === 'string') {
      this.db = new SyncDatabase(source, { timeout: 5000 })
      this.ownsDb = true
      if (source !== ':memory:') {
        this.db.pragma('journal_mode = WAL')
      }
    } else {
      this.db = source
      this.ownsDb = false
    }
    this.db.pragma('foreign_keys = ON')
    this.db.pragma('busy_timeout = 5000')
    this.db.exec(STORE_DB_SCHEMA_SQL)
  }

  close(): void {
    if (this.ownsDb) {
      this.db.close()
    }
  }

  upsertProduct(input: UpsertStoreProductInput, now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO store_products (
          product_id, handle, title, description, category, media_json, policies_json, active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET
          handle = excluded.handle, title = excluded.title, description = excluded.description,
          category = excluded.category, media_json = excluded.media_json, policies_json = excluded.policies_json,
          active = excluded.active, updated_at = excluded.updated_at`
      )
      .run(
        input.productId,
        input.handle,
        input.title,
        input.description ?? '',
        input.category ?? null,
        JSON.stringify(input.media ?? []),
        JSON.stringify(input.policies ?? []),
        input.active === false ? 0 : 1,
        now.toISOString()
      )
  }

  upsertVariant(input: UpsertStoreVariantInput, now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO store_variants (
          variant_id, product_id, sku, title, options_json, currency, price_minor,
          min_negotiated_minor, quantity_unit_code, quantity_unit_scale, quantity_unit_display,
          stock_available, stock_reserved, active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(variant_id) DO UPDATE SET
          product_id = excluded.product_id, sku = excluded.sku, title = excluded.title,
          options_json = excluded.options_json, currency = excluded.currency, price_minor = excluded.price_minor,
          min_negotiated_minor = excluded.min_negotiated_minor, quantity_unit_code = excluded.quantity_unit_code,
          quantity_unit_scale = excluded.quantity_unit_scale, quantity_unit_display = excluded.quantity_unit_display,
          stock_available = excluded.stock_available, active = excluded.active, updated_at = excluded.updated_at`
      )
      .run(
        input.variantId,
        input.productId,
        input.sku,
        input.title,
        JSON.stringify(input.options ?? {}),
        input.currency.toUpperCase(),
        input.priceMinor,
        input.minNegotiatedMinor ?? null,
        input.quantityUnitCode ?? 'C62',
        input.quantityUnitScale ?? 0,
        input.quantityUnitDisplay ?? 'each',
        input.stockAvailable,
        input.active === false ? 0 : 1,
        now.toISOString()
      )
  }

  upsertFulfillmentOption(input: UpsertFulfillmentOptionInput): void {
    this.db
      .prepare(
        `INSERT INTO store_fulfillment_options (
          option_id, method_type, title, price_minor, currency, eta_min_days, eta_max_days, location_label, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(option_id) DO UPDATE SET
          method_type = excluded.method_type, title = excluded.title, price_minor = excluded.price_minor,
          currency = excluded.currency, eta_min_days = excluded.eta_min_days, eta_max_days = excluded.eta_max_days,
          location_label = excluded.location_label, active = excluded.active`
      )
      .run(
        input.optionId,
        input.methodType,
        input.title,
        input.priceMinor,
        input.currency.toUpperCase(),
        input.etaMinDays ?? null,
        input.etaMaxDays ?? null,
        input.locationLabel ?? null,
        input.active === false ? 0 : 1
      )
  }

  listProducts(query: ListProductsQuery = {}): StoreProductPublic[] {
    const limit = Math.max(1, Math.min(100, query.limit ?? 50))
    const offset = Math.max(0, query.offset ?? 0)
    const where: string[] = ['active = 1']
    const params: (string | number)[] = []

    if (query.category) {
      where.push('category = ?')
      params.push(query.category)
    }
    if (query.query && query.query.trim()) {
      const like = `%${query.query.trim()}%`
      where.push('(title LIKE ? OR description LIKE ? OR handle LIKE ?)')
      params.push(like, like, like)
    }

    const products = this.db
      .prepare(
        `SELECT product_id, handle, title, description, category, media_json, policies_json, active, updated_at
         FROM store_products WHERE ${where.join(' AND ')}
         ORDER BY updated_at DESC, product_id ASC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as ProductRow[]

    return products
      .map((product) => this.hydrateProduct(product, query.inStockOnly === true))
      .filter((product) => !query.inStockOnly || product.variants.length > 0)
  }

  getProduct(productId: string): StoreProductPublic | null {
    const row = this.db
      .prepare(
        `SELECT product_id, handle, title, description, category, media_json, policies_json, active, updated_at
         FROM store_products WHERE product_id = ? AND active = 1`
      )
      .get(productId) as ProductRow | undefined
    return row ? this.hydrateProduct(row, false) : null
  }

  getVariant(variantId: string): StoreVariantPublic | null {
    const row = this.db
      .prepare(
        `SELECT variant_id, product_id, sku, title, options_json, currency, price_minor,
                min_negotiated_minor, quantity_unit_code, quantity_unit_scale, quantity_unit_display,
                stock_available, stock_reserved, active, updated_at
         FROM store_variants WHERE variant_id = ? AND active = 1`
      )
      .get(variantId) as VariantRow | undefined
    return row ? toPublicVariant(row) : null
  }

  listFulfillmentOptions(): StoreFulfillmentOption[] {
    const rows = this.db
      .prepare(
        `SELECT option_id, method_type, title, price_minor, currency, eta_min_days, eta_max_days, location_label, active
         FROM store_fulfillment_options WHERE active = 1 ORDER BY price_minor ASC, option_id ASC`
      )
      .all() as FulfillmentRow[]
    return rows.map((row) => ({
      option_id: row.option_id,
      method_type: row.method_type,
      title: row.title,
      price_minor: row.price_minor,
      currency: row.currency,
      eta_min_days: row.eta_min_days,
      eta_max_days: row.eta_max_days,
      location_label: row.location_label,
      active: row.active === 1
    }))
  }

  /** The public catalog with its content digest; it carries no signature (see `catalogSnapshotDigest`). */
  exportCatalogSnapshot(resourceId: string, now: Date = new Date()): CatalogSnapshot {
    const products = this.listProducts({ limit: 100, offset: 0 })
    const fulfillmentOptions = this.listFulfillmentOptions()
    const currency = products[0]?.variants[0]?.currency ?? fulfillmentOptions[0]?.currency ?? 'USD'
    const unsignedPayload = {
      schema_version: '1.0' as const,
      resource_id: resourceId,
      currency,
      generated_at: now.toISOString(),
      products,
      fulfillment_options: fulfillmentOptions
    }
    assertNoLocalPathExposure(unsignedPayload, 'catalog_snapshot')
    return {
      ...unsignedPayload,
      content_digest: catalogSnapshotDigest(JSON.stringify(unsignedPayload)),
      signature_status: 'unsigned'
    }
  }

  expireStaleReservations(now: Date = new Date()): number {
    return runImmediateTx(this.db, () => sweepExpiredReservationsInTx(this.db, now.toISOString()))
  }

  reserveInventory(input: ReserveInventoryInput): ReserveInventoryResult {
    return reserveInventoryInDb(this.db, input)
  }

  extendReservation(checkoutId: string, expiresAt: string): number {
    return runImmediateTx(this.db, () =>
      Number(
        this.db
          .prepare(`UPDATE store_inventory_reservations SET expires_at = ? WHERE checkout_id = ?`)
          .run(expiresAt, checkoutId).changes
      )
    )
  }

  commitReservation(input: CommitReservationInput): OrderRecord {
    return commitReservationInDb(this.db, input)
  }

  releaseReservation(checkoutId: string): number {
    return runImmediateTx(this.db, () =>
      releaseCheckoutInTx(this.db, checkoutId, new Date().toISOString())
    )
  }

  getOrder(orderId: string): OrderRecord | null {
    const row = this.db
      .prepare(
        `SELECT order_id, checkout_id, idempotency_key, negotiation_id, buyer_ref_json, currency,
                line_items_json, fulfillment_json, totals_json, total_minor, payment_handler_id,
                payment_transaction_ref, settlement_mode, approved_by_account_id, status,
                permalink_url, created_at, updated_at
         FROM store_orders WHERE order_id = ?`
      )
      .get(orderId) as OrderRow | undefined
    return row ? toOrderRecord(row) : null
  }

  getOrderByCheckoutId(checkoutId: string): OrderRecord | null {
    const row = this.db
      .prepare(
        `SELECT order_id, checkout_id, idempotency_key, negotiation_id, buyer_ref_json, currency,
                line_items_json, fulfillment_json, totals_json, total_minor, payment_handler_id,
                payment_transaction_ref, settlement_mode, approved_by_account_id, status,
                permalink_url, created_at, updated_at
         FROM store_orders WHERE checkout_id = ?`
      )
      .get(checkoutId) as OrderRow | undefined
    return row ? toOrderRecord(row) : null
  }

  private hydrateProduct(product: ProductRow, inStockOnly: boolean): StoreProductPublic {
    const variantRows = this.db
      .prepare(
        `SELECT variant_id, product_id, sku, title, options_json, currency, price_minor,
                min_negotiated_minor, quantity_unit_code, quantity_unit_scale, quantity_unit_display,
                stock_available, stock_reserved, active, updated_at
         FROM store_variants WHERE product_id = ? AND active = 1
         ORDER BY price_minor ASC, variant_id ASC`
      )
      .all(product.product_id) as VariantRow[]
    const variants = variantRows
      .map(toPublicVariant)
      .filter((variant) => !inStockOnly || variant.in_stock)
    return {
      product_id: product.product_id,
      handle: product.handle,
      title: product.title,
      description: product.description,
      category: product.category,
      media: parseJsonSafe<CatalogProductMedia[]>(product.media_json, []),
      policies: parseJsonSafe<Record<string, unknown>[]>(product.policies_json, []),
      active: product.active === 1,
      updated_at: product.updated_at,
      variants
    }
  }
}
