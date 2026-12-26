// Types, error class, HMAC catalog signer, and deterministic settlement policy evaluation for `StoreDbAdapter`.
import { createHash } from 'node:crypto'
import {
  normalizeSettlementPolicy,
  type CatalogProductMedia,
  type CheckoutLineItem,
  type CheckoutTotal,
  type OrderSettlementMode,
  type SettlementPolicyInput
} from '../../shared/ucp/ucp-wire'

export const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000
export const OWNER_APPROVAL_RESERVATION_TTL_MS = 24 * 60 * 60 * 1000

export type StoreDbErrorCode =
  | 'VARIANT_NOT_FOUND'
  | 'INVALID_QUANTITY'
  | 'OUT_OF_STOCK'
  | 'BELOW_PRICE_FLOOR'
  | 'CURRENCY_MISMATCH'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'RESERVATION_NOT_FOUND'
  | 'RESERVATION_EXPIRED'

export class StoreDbError extends Error {
  constructor(
    public readonly code: StoreDbErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'StoreDbError'
  }
}

export type UpsertStoreProductInput = {
  productId: string
  handle: string
  title: string
  description?: string
  category?: string | null
  media?: readonly CatalogProductMedia[]
  policies?: readonly Record<string, unknown>[]
  active?: boolean
}

export type UpsertStoreVariantInput = {
  variantId: string
  productId: string
  sku: string
  title: string
  options?: Readonly<Record<string, string>>
  currency: string
  priceMinor: number
  minNegotiatedMinor?: number | null
  quantityUnitCode?: string
  quantityUnitScale?: number
  quantityUnitDisplay?: string
  stockAvailable: number
  active?: boolean
}

export type UpsertFulfillmentOptionInput = {
  optionId: string
  methodType: 'shipping' | 'pickup' | 'digital'
  title: string
  priceMinor: number
  currency: string
  etaMinDays?: number | null
  etaMaxDays?: number | null
  locationLabel?: string | null
  active?: boolean
}

export type ListProductsQuery = {
  query?: string
  category?: string
  inStockOnly?: boolean
  limit?: number
  offset?: number
}

export type ReserveItemRequest = {
  variantId: string
  quantity: number
  /** Only honored when `negotiationId` is present and value >= `min_negotiated_minor` (or `ownerApprovedOverride`). */
  negotiatedUnitPriceMinor?: number
}

export type ReserveInventoryInput = {
  checkoutId: string
  idempotencyKey: string
  items: readonly ReserveItemRequest[]
  negotiationId?: string | null
  ownerApprovedOverride?: boolean
  fulfillmentMinor?: number
  taxMinor?: number
  ttlMs?: number
  expiresAt?: string
  now?: Date
}

export type ReserveInventoryShortage = {
  variantId: string
  requested: number
  available: number
}

export type ReserveInventoryResult =
  | {
      ok: true
      checkoutId: string
      replayed: boolean
      currency: string
      lineItems: CheckoutLineItem[]
      totals: CheckoutTotal[]
      totalMinor: number
      expiresAt: string
    }
  | {
      ok: false
      errorCode: 'out_of_stock'
      shortages: ReserveInventoryShortage[]
    }

export type CommitReservationInput = {
  checkoutId: string
  idempotencyKey: string
  negotiationId?: string | null
  buyerRef: Readonly<Record<string, unknown>>
  fulfillment: Readonly<Record<string, unknown>>
  fulfillmentMinor?: number
  taxMinor?: number
  paymentHandlerId: string
  paymentTransactionRef: string
  settlementMode: OrderSettlementMode
  approvedByAccountId?: string | null
  permalinkUrl: string
  now?: Date
}

export type SettlementEvaluationInput = {
  policy: SettlementPolicyInput
  totalMinor: number
  autoAcceptMaxAmount?: number | null
  hasCustomNegotiatedTerms?: boolean
}

export type SettlementEvaluationDecision = {
  mode: 'auto_accept' | 'owner_approval'
  reason: string
}

/**
 * SHA-256 of a catalog snapshot's canonical payload. Snapshots are unsigned until hosts hold real
 * signing keys: the digest lets a reader detect a changed snapshot when it got the digest from a
 * source it already trusts, and proves nothing about who produced the snapshot.
 */
export function catalogSnapshotDigest(canonicalPayload: string): string {
  return `sha256:${createHash('sha256').update(canonicalPayload).digest('hex')}`
}

/** Evaluates Merchant-of-Record settlement policy deterministically in host code. */
export function evaluateSettlementPolicy(
  input: SettlementEvaluationInput
): SettlementEvaluationDecision {
  const normalized = normalizeSettlementPolicy(input.policy)
  const hasCustomTerms = input.hasCustomNegotiatedTerms === true

  if (normalized === 'owner_approval') {
    return {
      mode: 'owner_approval',
      reason: 'Resource settlement policy requires explicit owner approval.'
    }
  }

  if (normalized === 'auto_accept') {
    if (
      input.autoAcceptMaxAmount !== undefined &&
      input.autoAcceptMaxAmount !== null &&
      input.totalMinor > input.autoAcceptMaxAmount
    ) {
      return {
        mode: 'owner_approval',
        reason: `Order total ${input.totalMinor} exceeds auto-accept ceiling ${input.autoAcceptMaxAmount}.`
      }
    }
    return { mode: 'auto_accept', reason: 'Within auto-accept policy bounds.' }
  }

  if (hasCustomTerms) {
    return {
      mode: 'owner_approval',
      reason: 'Orders with custom negotiated terms require owner approval.'
    }
  }
  if (input.autoAcceptMaxAmount === undefined || input.autoAcceptMaxAmount === null) {
    return {
      mode: 'owner_approval',
      reason: 'Missing auto_accept_max_amount threshold; defaulting safely to owner approval.'
    }
  }
  if (input.totalMinor <= input.autoAcceptMaxAmount) {
    return {
      mode: 'auto_accept',
      reason: `Order total ${input.totalMinor} is within threshold ${input.autoAcceptMaxAmount}.`
    }
  }
  return {
    mode: 'owner_approval',
    reason: `Order total ${input.totalMinor} exceeds threshold ${input.autoAcceptMaxAmount}.`
  }
}
