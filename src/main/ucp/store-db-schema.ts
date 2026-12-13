// SQLite DDL, row types, transaction helper, and pure mappers for `StoreDbAdapter`.
import type {
  CheckoutLineItem,
  CheckoutTotal,
  OrderRecord,
  OrderSettlementMode,
  OrderStatus,
  StoreVariantPublic
} from '../../shared/ucp/ucp-wire'
import type SyncDatabase from '../sqlite/sync-database'

export const STORE_DB_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS store_products (
  product_id        TEXT PRIMARY KEY,
  handle            TEXT NOT NULL UNIQUE,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  category          TEXT,
  media_json        TEXT NOT NULL DEFAULT '[]',
  policies_json     TEXT NOT NULL DEFAULT '[]',
  active            INTEGER NOT NULL DEFAULT 1,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_variants (
  variant_id            TEXT PRIMARY KEY,
  product_id            TEXT NOT NULL REFERENCES store_products(product_id) ON DELETE CASCADE,
  sku                   TEXT NOT NULL UNIQUE,
  title                 TEXT NOT NULL,
  options_json          TEXT NOT NULL DEFAULT '{}',
  currency              TEXT NOT NULL,
  price_minor           INTEGER NOT NULL CHECK (price_minor >= 0),
  min_negotiated_minor  INTEGER,
  quantity_unit_code    TEXT NOT NULL DEFAULT 'C62',
  quantity_unit_scale   INTEGER NOT NULL DEFAULT 0 CHECK (quantity_unit_scale BETWEEN 0 AND 15),
  quantity_unit_display TEXT NOT NULL DEFAULT 'each',
  stock_available       INTEGER NOT NULL DEFAULT 0 CHECK (stock_available >= 0),
  stock_reserved        INTEGER NOT NULL DEFAULT 0 CHECK (stock_reserved >= 0),
  active                INTEGER NOT NULL DEFAULT 1,
  updated_at            TEXT NOT NULL,
  CHECK (stock_reserved <= stock_available)
);

CREATE TABLE IF NOT EXISTS store_fulfillment_options (
  option_id         TEXT PRIMARY KEY,
  method_type       TEXT NOT NULL CHECK (method_type IN ('shipping', 'pickup', 'digital')),
  title             TEXT NOT NULL,
  price_minor       INTEGER NOT NULL CHECK (price_minor >= 0),
  currency          TEXT NOT NULL,
  eta_min_days      INTEGER,
  eta_max_days      INTEGER,
  location_label    TEXT,
  active            INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS store_inventory_reservations (
  reservation_id    TEXT PRIMARY KEY,
  checkout_id       TEXT NOT NULL,
  variant_id        TEXT NOT NULL REFERENCES store_variants(variant_id) ON DELETE CASCADE,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_minor  INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  negotiation_id    TEXT,
  expires_at        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  UNIQUE (checkout_id, variant_id)
);
CREATE INDEX IF NOT EXISTS idx_store_res_expiry ON store_inventory_reservations(expires_at);
CREATE INDEX IF NOT EXISTS idx_store_res_checkout ON store_inventory_reservations(checkout_id);

CREATE TABLE IF NOT EXISTS store_reservation_idempotency (
  idempotency_key   TEXT PRIMARY KEY,
  checkout_id       TEXT NOT NULL,
  request_hash      TEXT NOT NULL,
  response_json     TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_orders (
  order_id                TEXT PRIMARY KEY,
  checkout_id             TEXT NOT NULL UNIQUE,
  idempotency_key         TEXT NOT NULL UNIQUE,
  negotiation_id          TEXT,
  buyer_ref_json          TEXT NOT NULL,
  currency                TEXT NOT NULL,
  line_items_json         TEXT NOT NULL,
  fulfillment_json        TEXT NOT NULL,
  totals_json             TEXT NOT NULL,
  total_minor             INTEGER NOT NULL CHECK (total_minor >= 0),
  payment_handler_id      TEXT NOT NULL,
  payment_transaction_ref TEXT NOT NULL,
  settlement_mode         TEXT NOT NULL CHECK (settlement_mode IN ('auto_accept', 'owner_approved')),
  approved_by_account_id  TEXT,
  status                  TEXT NOT NULL CHECK (status IN ('confirmed', 'fulfilling', 'fulfilled', 'canceled', 'refunded')),
  permalink_url           TEXT NOT NULL,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_order_events (
  event_id          TEXT PRIMARY KEY,
  order_id          TEXT NOT NULL REFERENCES store_orders(order_id) ON DELETE CASCADE,
  event_type        TEXT NOT NULL,
  payload_json      TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
`

export type ProductRow = {
  product_id: string
  handle: string
  title: string
  description: string
  category: string | null
  media_json: string
  policies_json: string
  active: number
  updated_at: string
}

export type VariantRow = {
  variant_id: string
  product_id: string
  sku: string
  title: string
  options_json: string
  currency: string
  price_minor: number
  min_negotiated_minor: number | null
  quantity_unit_code: string
  quantity_unit_scale: number
  quantity_unit_display: string
  stock_available: number
  stock_reserved: number
  active: number
  updated_at: string
}

export type FulfillmentRow = {
  option_id: string
  method_type: 'shipping' | 'pickup' | 'digital'
  title: string
  price_minor: number
  currency: string
  eta_min_days: number | null
  eta_max_days: number | null
  location_label: string | null
  active: number
}

export type ReservationRow = {
  reservation_id: string
  checkout_id: string
  variant_id: string
  quantity: number
  unit_price_minor: number
  negotiation_id: string | null
  expires_at: string
  created_at: string
}

export type OrderRow = {
  order_id: string
  checkout_id: string
  idempotency_key: string
  negotiation_id: string | null
  buyer_ref_json: string
  currency: string
  line_items_json: string
  fulfillment_json: string
  totals_json: string
  total_minor: number
  payment_handler_id: string
  payment_transaction_ref: string
  settlement_mode: OrderSettlementMode
  approved_by_account_id: string | null
  status: OrderStatus
  permalink_url: string
  created_at: string
  updated_at: string
}

export function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function runImmediateTx<T>(db: SyncDatabase, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

export function toPublicVariant(row: VariantRow): StoreVariantPublic {
  return {
    variant_id: row.variant_id,
    product_id: row.product_id,
    sku: row.sku,
    title: row.title,
    options: parseJsonSafe<Record<string, string>>(row.options_json, {}),
    currency: row.currency,
    price_minor: row.price_minor,
    quantity_unit_code: row.quantity_unit_code,
    quantity_unit_scale: row.quantity_unit_scale,
    quantity_unit_display: row.quantity_unit_display,
    stock_available: row.stock_available,
    stock_reserved: row.stock_reserved,
    in_stock: row.stock_available - row.stock_reserved > 0,
    active: row.active === 1,
    updated_at: row.updated_at
  }
}

export function toOrderRecord(row: OrderRow): OrderRecord {
  return {
    order_id: row.order_id,
    checkout_id: row.checkout_id,
    idempotency_key: row.idempotency_key,
    negotiation_id: row.negotiation_id,
    buyer_ref: parseJsonSafe<Record<string, unknown>>(row.buyer_ref_json, {}),
    currency: row.currency,
    line_items: parseJsonSafe<CheckoutLineItem[]>(row.line_items_json, []),
    fulfillment: parseJsonSafe<Record<string, unknown>>(row.fulfillment_json, {}),
    totals: parseJsonSafe<CheckoutTotal[]>(row.totals_json, []),
    total_minor: row.total_minor,
    payment_handler_id: row.payment_handler_id,
    payment_transaction_ref: row.payment_transaction_ref,
    settlement_mode: row.settlement_mode,
    approved_by_account_id: row.approved_by_account_id,
    status: row.status,
    permalink_url: row.permalink_url,
    created_at: row.created_at,
    updated_at: row.updated_at
  }
}

export function computeCheckoutTotals(
  lineItems: readonly CheckoutLineItem[],
  discountMinor: number,
  fulfillmentMinor: number,
  taxMinor: number
): { totals: CheckoutTotal[]; totalMinor: number } {
  const subtotalMinor = lineItems.reduce((sum, item) => sum + item.line_total_minor, 0)
  const totalMinor = Math.max(0, subtotalMinor - discountMinor + fulfillmentMinor + taxMinor)
  const totals: CheckoutTotal[] = [{ type: 'subtotal', amount_minor: subtotalMinor }]
  if (discountMinor > 0) {
    totals.push({ type: 'discount', amount_minor: -discountMinor })
  }
  if (fulfillmentMinor > 0) {
    totals.push({ type: 'fulfillment', amount_minor: fulfillmentMinor })
  }
  if (taxMinor > 0) {
    totals.push({ type: 'tax', amount_minor: taxMinor })
  }
  totals.push({ type: 'total', amount_minor: totalMinor })
  return { totals, totalMinor }
}
