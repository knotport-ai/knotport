// Normalizes flat `knotport-server` Phase 7a/7b JSON responses (as well as legacy
// enveloped shapes) into validated client UCP domain models.
import { randomUUID } from 'node:crypto'
import {
  CheckoutSessionWire,
  NegotiationEventWire,
  NegotiationSessionWire,
  NetworkResourceWire,
  OrderRecordWire,
  UCP_DEFAULT_VERSION,
  type CheckoutSession,
  type NegotiationEvent,
  type NegotiationSession,
  type NetworkResource,
  type OrderRecord,
  type UcpPublishResourceInput,
  type UcpUpdateResourceInput
} from '../../shared/ucp/ucp-wire'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Wire allowlists matching `knotport-server` `#[serde(deny_unknown_fields)]` request models.
const PUBLISH_WIRE_KEYS = [
  'client_operation_id',
  'owner_kind',
  'owner_conversation_id',
  'group_slug',
  'resource_slug',
  'resource_kind',
  'title',
  'summary',
  'category',
  'tags',
  'assigned_bot_ids',
  'visibility_tier',
  'transact_tier',
  'settlement_policy',
  'auto_accept_max_amount',
  'currency',
  'payment_mode',
  'catalog_edge_cache_enabled',
  'catalog_edge_cache',
  'price_min_minor',
  'price_max_minor',
  'custom_domain'
] as const

const UPDATE_WIRE_KEYS = [
  'title',
  'summary',
  'category',
  'tags',
  'assigned_bot_ids',
  'visibility_tier',
  'transact_tier',
  'settlement_policy',
  'auto_accept_max_amount',
  'currency',
  'payment_mode',
  'status',
  'catalog_edge_cache_enabled',
  'catalog_edge_cache',
  'price_min_minor',
  'price_max_minor',
  'custom_domain'
] as const

function pickWireFields(
  source: Record<string, unknown>,
  allowedKeys: readonly string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of allowedKeys) {
    if (key in source && source[key] !== undefined) {
      out[key] = source[key]
    }
  }
  return out
}

export function buildPublishResourceWirePayload(
  input: UcpPublishResourceInput
): Record<string, unknown> {
  const wirePayload = pickWireFields(input as Record<string, unknown>, PUBLISH_WIRE_KEYS)
  const trimmedOpId =
    typeof input.client_operation_id === 'string' ? input.client_operation_id.trim() : ''
  wirePayload.client_operation_id = UUID_REGEX.test(trimmedOpId) ? trimmedOpId : randomUUID()
  return wirePayload
}

export function buildUpdateResourceWirePayload(
  patch: UcpUpdateResourceInput
): Record<string, unknown> {
  return pickWireFields(patch as Record<string, unknown>, UPDATE_WIRE_KEYS)
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function normalizeLineItem(raw: unknown, fallbackCurrency: string): unknown {
  const item = asRecord(raw)
  if (!item) {
    return raw
  }
  const variantId =
    typeof item.variant_id === 'string' && item.variant_id.length > 0
      ? item.variant_id
      : typeof item.item_id === 'string' && item.item_id.length > 0
        ? item.item_id
        : undefined
  const quantity = typeof item.quantity === 'number' ? item.quantity : 1
  const unitPriceMinor =
    typeof item.unit_price_minor === 'number'
      ? item.unit_price_minor
      : typeof item.proposed_unit_price_minor === 'number'
        ? item.proposed_unit_price_minor
        : 0
  const lineTotalMinor =
    typeof item.line_total_minor === 'number' ? item.line_total_minor : quantity * unitPriceMinor
  const currency =
    typeof item.currency === 'string' && item.currency.length === 3
      ? item.currency
      : fallbackCurrency

  return {
    ...item,
    ...(variantId ? { variant_id: variantId } : {}),
    quantity,
    unit_price_minor: unitPriceMinor,
    line_total_minor: lineTotalMinor,
    currency
  }
}

function normalizeTotal(raw: unknown): unknown {
  const entry = asRecord(raw)
  if (!entry) {
    return raw
  }
  const amountMinor =
    typeof entry.amount_minor === 'number'
      ? entry.amount_minor
      : typeof entry.amount === 'number'
        ? entry.amount
        : 0
  return {
    ...entry,
    amount_minor: amountMinor
  }
}

export function parseResourceResponse(raw: unknown): NetworkResource {
  const record = asRecord(raw)
  const candidate = record && 'resource' in record ? record.resource : raw
  return NetworkResourceWire.parse(candidate)
}

export function parseOrderResponse(raw: unknown): OrderRecord {
  const record = asRecord(raw)
  const candidate = asRecord(record && 'order' in record ? record.order : raw)
  if (!candidate) {
    return OrderRecordWire.parse(raw)
  }
  const currency = typeof candidate.currency === 'string' ? candidate.currency : 'USD'
  const lineItems = Array.isArray(candidate.line_items)
    ? candidate.line_items.map((item) => normalizeLineItem(item, currency))
    : []
  const totals = Array.isArray(candidate.totals) ? candidate.totals.map(normalizeTotal) : []

  return OrderRecordWire.parse({
    ...candidate,
    order_id: candidate.order_id ?? candidate.id,
    idempotency_key:
      candidate.idempotency_key ?? `ord:${String(candidate.order_id ?? candidate.id ?? '')}`,
    buyer_ref: asRecord(candidate.buyer_ref) ?? {},
    fulfillment: asRecord(candidate.fulfillment) ?? {},
    line_items: lineItems,
    totals,
    updated_at: candidate.updated_at ?? candidate.created_at
  })
}

export function parseCheckoutResponse(raw: unknown): {
  checkout: CheckoutSession
  order: OrderRecord | null
} {
  const record = asRecord(raw)
  const rawCheckout = asRecord(record && 'checkout' in record ? record.checkout : raw)
  const rawOrder =
    record && 'order' in record
      ? record.order
      : rawCheckout && 'order' in rawCheckout
        ? rawCheckout.order
        : null

  if (!rawCheckout) {
    return {
      checkout: CheckoutSessionWire.parse(raw),
      order: rawOrder ? parseOrderResponse(rawOrder) : null
    }
  }

  const currency = typeof rawCheckout.currency === 'string' ? rawCheckout.currency : 'USD'
  const lineItems = Array.isArray(rawCheckout.line_items)
    ? rawCheckout.line_items.map((item) => normalizeLineItem(item, currency))
    : []
  const totals = Array.isArray(rawCheckout.totals) ? rawCheckout.totals.map(normalizeTotal) : []

  const checkout = CheckoutSessionWire.parse({
    ...rawCheckout,
    checkout_id: rawCheckout.checkout_id ?? rawCheckout.id,
    line_items: lineItems,
    totals
  })
  const order = rawOrder ? parseOrderResponse(rawOrder) : null
  return { checkout, order }
}

export function parseNegotiationResponse(raw: unknown): {
  negotiation: NegotiationSession
  events: NegotiationEvent[]
} {
  const record = asRecord(raw)
  const rawNegotiation = asRecord(record && 'negotiation' in record ? record.negotiation : raw)
  const rawEvents =
    record && Array.isArray(record.events)
      ? record.events
      : rawNegotiation && Array.isArray(rawNegotiation.events)
        ? rawNegotiation.events
        : []

  if (!rawNegotiation) {
    return {
      negotiation: NegotiationSessionWire.parse(raw),
      events: []
    }
  }

  const currency = typeof rawNegotiation.currency === 'string' ? rawNegotiation.currency : 'USD'
  const ucpHeader = asRecord(rawNegotiation.ucp)
  const negotiation = NegotiationSessionWire.parse({
    ...rawNegotiation,
    negotiated_ucp_version:
      rawNegotiation.negotiated_ucp_version ??
      (typeof ucpHeader?.version === 'string' ? ucpHeader.version : UCP_DEFAULT_VERSION),
    active_capabilities:
      rawNegotiation.active_capabilities ?? asRecord(ucpHeader?.capabilities) ?? {},
    latest_offer: rawNegotiation.latest_offer ?? rawNegotiation.latest_offer_json ?? null,
    agreed_terms: rawNegotiation.agreed_terms ?? rawNegotiation.agreed_terms_json ?? null
  })

  const events = rawEvents.map((rawEvent) => {
    const ev = asRecord(rawEvent)
    if (!ev) {
      return NegotiationEventWire.parse(rawEvent)
    }
    const items = Array.isArray(ev.proposed_line_items)
      ? ev.proposed_line_items.map((item) => normalizeLineItem(item, currency))
      : []
    return NegotiationEventWire.parse({
      ...ev,
      proposed_line_items: items
    })
  })

  return { negotiation, events }
}
