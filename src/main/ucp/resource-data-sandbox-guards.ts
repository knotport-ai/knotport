// Scope, rate-limit, line-item bound, and quote helpers for `ResourceDataSandboxProxy`.
import { randomUUID } from 'node:crypto'
import type {
  CheckoutLineItem,
  CheckoutTotal,
  SettlementPolicyInput
} from '../../shared/ucp/ucp-wire'
import { evaluateSettlementPolicy, type StoreDbAdapter } from './store-db-adapter'
import {
  ResourceSandboxError,
  type ResourceSandboxConfig,
  type SandboxCallerContext,
  type SandboxLineItemInput,
  type SandboxQuoteResult,
  type UcpAuditOperation,
  type UcpAuditRecord
} from './resource-data-sandbox-types'

const MAX_AUDIT_BUFFER = 500

export type SandboxLimits = {
  maxQtyPerLine: number
  maxLineItems: number
  maxConcurrentReservations: number
  maxCatalogLimit: number
  maxRequestsPerMinute: number
}

export function resolveSandboxLimits(config: ResourceSandboxConfig): SandboxLimits {
  return {
    maxQtyPerLine: config.maxQuantityPerLine ?? 100,
    maxLineItems: config.maxLineItemsPerCheckout ?? 25,
    maxConcurrentReservations: config.maxConcurrentReservationsPerBuyer ?? 3,
    maxCatalogLimit: config.maxCatalogPageLimit ?? 50,
    maxRequestsPerMinute: config.maxRequestsPerMinute ?? 60
  }
}

/** The seller's store; a grant-only proxy has none and refuses store calls. */
export function requireSandboxStore(
  config: ResourceSandboxConfig
): Required<Pick<ResourceSandboxConfig, 'adapter' | 'settlementPolicy'>> {
  const { adapter, settlementPolicy } = config
  if (!adapter || !settlementPolicy) {
    throw new ResourceSandboxError('STORE_UNAVAILABLE', 'This sandbox has no store to read.')
  }
  return { adapter, settlementPolicy }
}

export class SandboxAuditLedger {
  private readonly buffer: UcpAuditRecord[] = []

  constructor(
    private readonly resourceId: string,
    private readonly nowFn: () => Date,
    private readonly onAudit?: (record: UcpAuditRecord) => void
  ) {}

  entries(): readonly UcpAuditRecord[] {
    return Object.freeze([...this.buffer])
  }

  emit(entry: Omit<UcpAuditRecord, 'auditId' | 'timestamp' | 'resourceId'>): void {
    const record: UcpAuditRecord = Object.freeze({
      auditId: `aud_${randomUUID()}`,
      timestamp: this.nowFn().toISOString(),
      resourceId: this.resourceId,
      ...entry
    })
    this.buffer.push(record)
    if (this.buffer.length > MAX_AUDIT_BUFFER) {
      this.buffer.shift()
    }
    this.onAudit?.(record)
  }
}

export function enforceSandboxScopeAndRate(args: {
  expectedResourceId: string
  caller: SandboxCallerContext
  operation: UcpAuditOperation
  maxRequestsPerMinute: number
  nowMs: number
  rateWindowByRequester: Map<string, number[]>
  audit: SandboxAuditLedger
  checkoutId?: string
}): void {
  const {
    expectedResourceId,
    caller,
    operation,
    maxRequestsPerMinute,
    nowMs,
    rateWindowByRequester,
    audit,
    checkoutId
  } = args
  if (caller.resourceId !== expectedResourceId) {
    audit.emit({
      requesterId: caller.requesterId,
      operation,
      outcome: 'denied',
      checkoutId: checkoutId ?? null,
      detail: `Attempted cross-resource access to "${caller.resourceId}" on proxy scoped to "${expectedResourceId}".`
    })
    throw new ResourceSandboxError(
      'RESOURCE_SCOPE_MISMATCH',
      `Sandbox proxy is scoped to resource "${expectedResourceId}", not "${caller.resourceId}".`
    )
  }
  const timestamps = (rateWindowByRequester.get(caller.requesterId) ?? []).filter(
    (ts) => ts > nowMs - 60_000
  )
  if (timestamps.length >= maxRequestsPerMinute) {
    audit.emit({
      requesterId: caller.requesterId,
      operation,
      outcome: 'denied',
      checkoutId: checkoutId ?? null,
      detail: `Rate limit exceeded (${maxRequestsPerMinute}/min).`
    })
    throw new ResourceSandboxError(
      'RATE_LIMITED',
      `Rate limit exceeded for requester "${caller.requesterId}".`
    )
  }
  timestamps.push(nowMs)
  rateWindowByRequester.set(caller.requesterId, timestamps)
}

export function enforceSandboxLineItemBounds(args: {
  caller: SandboxCallerContext
  operation: UcpAuditOperation
  items: readonly SandboxLineItemInput[]
  maxLineItems: number
  maxQtyPerLine: number
  audit: SandboxAuditLedger
  checkoutId?: string
}): void {
  const { caller, operation, items, maxLineItems, maxQtyPerLine, audit, checkoutId } = args
  if (items.length === 0 || items.length > maxLineItems) {
    audit.emit({
      requesterId: caller.requesterId,
      operation,
      outcome: 'denied',
      checkoutId: checkoutId ?? null,
      detail: `Line item count ${items.length} outside bounds [1..${maxLineItems}].`
    })
    throw new ResourceSandboxError(
      'LINE_ITEM_BOUND_EXCEEDED',
      `Checkout must contain between 1 and ${maxLineItems} line items.`
    )
  }
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > maxQtyPerLine) {
      audit.emit({
        requesterId: caller.requesterId,
        operation,
        outcome: 'denied',
        checkoutId: checkoutId ?? null,
        detail: `Quantity ${item.quantity} for "${item.variantId}" outside bounds [1..${maxQtyPerLine}].`
      })
      throw new ResourceSandboxError(
        'QUANTITY_BOUND_EXCEEDED',
        `Quantity for "${item.variantId}" must be between 1 and ${maxQtyPerLine}.`
      )
    }
  }
}

export function buildAuthoritativeQuote(args: {
  resourceId: string
  adapter: StoreDbAdapter
  settlementPolicy: SettlementPolicyInput
  autoAcceptMaxAmount?: number | null
  items: readonly SandboxLineItemInput[]
  negotiationId?: string | null
  fulfillmentMinor?: number
  taxMinor?: number
}): SandboxQuoteResult {
  const lineItems: CheckoutLineItem[] = []
  let currency: string | null = null
  let hasCustomNegotiatedTerms = false

  for (const reqItem of args.items) {
    const variant = args.adapter.getVariant(reqItem.variantId)
    if (!variant) {
      throw new Error(`Variant "${reqItem.variantId}" not found.`)
    }
    if (currency === null) {
      currency = variant.currency
    } else if (currency !== variant.currency) {
      throw new Error(`Mixed currencies (${currency} vs ${variant.currency}) are not allowed.`)
    }
    const unitPriceMinor =
      args.negotiationId && reqItem.negotiatedUnitPriceMinor !== undefined
        ? reqItem.negotiatedUnitPriceMinor
        : variant.price_minor
    if (unitPriceMinor !== variant.price_minor) {
      hasCustomNegotiatedTerms = true
    }
    lineItems.push({
      variant_id: variant.variant_id,
      sku: variant.sku,
      title: variant.title,
      quantity: reqItem.quantity,
      unit_price_minor: unitPriceMinor,
      line_total_minor: unitPriceMinor * reqItem.quantity,
      currency: variant.currency
    })
  }

  const subtotalMinor = lineItems.reduce((sum, item) => sum + item.line_total_minor, 0)
  const fulfillmentMinor = Math.max(0, args.fulfillmentMinor ?? 0)
  const taxMinor = Math.max(0, args.taxMinor ?? 0)
  const totalMinor = subtotalMinor + fulfillmentMinor + taxMinor
  const totals: CheckoutTotal[] = [{ type: 'subtotal', amount_minor: subtotalMinor }]
  if (fulfillmentMinor > 0) {
    totals.push({ type: 'fulfillment', amount_minor: fulfillmentMinor })
  }
  if (taxMinor > 0) {
    totals.push({ type: 'tax', amount_minor: taxMinor })
  }
  totals.push({ type: 'total', amount_minor: totalMinor })

  return {
    resourceId: args.resourceId,
    currency: currency ?? 'USD',
    lineItems,
    totals,
    totalMinor,
    settlementDecision: evaluateSettlementPolicy({
      policy: args.settlementPolicy,
      totalMinor,
      autoAcceptMaxAmount: args.autoAcceptMaxAmount,
      hasCustomNegotiatedTerms
    })
  }
}
