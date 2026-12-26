// Host-mediated `ResourceDataSandboxProxy` for non-owner/external UCP operations.
// Enforces resource-scoped read/write boundaries, quantity/rate limits, authoritative
// catalog pricing, settlement policy routing, and structured audit emission.
import type { StoreProductPublic } from '../../shared/ucp/ucp-wire'
import {
  OWNER_APPROVAL_RESERVATION_TTL_MS,
  evaluateSettlementPolicy,
  type ListProductsQuery,
  type ReserveInventoryResult
} from './store-db-adapter'
import { GrantSandboxScope, type GrantInvokeCall } from './resource-data-sandbox-grant'
import {
  SandboxAuditLedger,
  buildAuthoritativeQuote,
  enforceSandboxLineItemBounds,
  enforceSandboxScopeAndRate,
  requireSandboxStore,
  resolveSandboxLimits,
  type SandboxLimits
} from './resource-data-sandbox-guards'
import {
  ResourceSandboxError,
  type ResourceSandboxConfig,
  type SandboxApprovalRequestResult,
  type SandboxCallerContext,
  type SandboxLineItemInput,
  type SandboxMockCompleteResult,
  type SandboxQuoteResult,
  type UcpAuditOperation,
  type UcpAuditRecord
} from './resource-data-sandbox-types'

export * from './resource-data-sandbox-types'

export class ResourceDataSandboxProxy {
  private readonly limits: SandboxLimits
  private readonly nowFn: () => Date
  private readonly audit: SandboxAuditLedger
  private readonly rateWindowByRequester = new Map<string, number[]>()
  private readonly activeCheckoutsByBuyer = new Map<string, Set<string>>()
  private readonly grantScope: GrantSandboxScope | null

  constructor(private readonly config: ResourceSandboxConfig) {
    this.limits = resolveSandboxLimits(config)
    this.nowFn = config.now ?? (() => new Date())
    this.audit = new SandboxAuditLedger(config.resourceId, this.nowFn, config.onAudit)
    this.grantScope = config.grant
      ? new GrantSandboxScope(config.grant, this.audit, this.nowFn)
      : null
  }

  get resourceId(): string {
    return this.config.resourceId
  }

  getAuditLog(): readonly UcpAuditRecord[] {
    return this.audit.entries()
  }

  /** Tool: `ucp_catalog_query` — strictly read-only, bounded product search. */
  queryCatalog(caller: SandboxCallerContext, query: ListProductsQuery = {}): StoreProductPublic[] {
    this.enforceScopeAndRate(caller, 'catalog_query')
    const products = this.store().adapter.listProducts({
      ...query,
      limit: Math.max(1, Math.min(this.limits.maxCatalogLimit, query.limit ?? 20)),
      offset: Math.max(0, query.offset ?? 0)
    })
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'catalog_query',
      outcome: 'allowed',
      detail: `Returned ${products.length} product(s).`
    })
    return products
  }

  /** Tool: `ucp_quote_create` — computes authoritative totals from SKU catalog. */
  createQuote(
    caller: SandboxCallerContext,
    args: {
      items: readonly SandboxLineItemInput[]
      negotiationId?: string | null
      fulfillmentMinor?: number
      taxMinor?: number
    }
  ): SandboxQuoteResult {
    this.enforceScopeAndRate(caller, 'quote_create')
    enforceSandboxLineItemBounds({
      caller,
      operation: 'quote_create',
      items: args.items,
      maxLineItems: this.limits.maxLineItems,
      maxQtyPerLine: this.limits.maxQtyPerLine,
      audit: this.audit
    })
    const quote = buildAuthoritativeQuote({
      resourceId: this.config.resourceId,
      ...this.store(),
      autoAcceptMaxAmount: this.config.autoAcceptMaxAmount,
      ...args
    })
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'quote_create',
      outcome: 'allowed',
      negotiationId: args.negotiationId ?? null,
      totalMinor: quote.totalMinor,
      detail: `Quoted ${quote.lineItems.length} line item(s) totaling ${quote.totalMinor} ${quote.currency}.`
    })
    return quote
  }

  /** Tool: `ucp_checkout_reserve` — atomically reserves stock with buyer cap and authoritative pricing. */
  reserveCheckout(
    caller: SandboxCallerContext,
    args: {
      checkoutId: string
      idempotencyKey: string
      items: readonly SandboxLineItemInput[]
      negotiationId?: string | null
      fulfillmentMinor?: number
      taxMinor?: number
      ttlMs?: number
    }
  ): ReserveInventoryResult {
    this.enforceScopeAndRate(caller, 'checkout_reserve', args.checkoutId)
    enforceSandboxLineItemBounds({
      caller,
      operation: 'checkout_reserve',
      items: args.items,
      maxLineItems: this.limits.maxLineItems,
      maxQtyPerLine: this.limits.maxQtyPerLine,
      audit: this.audit,
      checkoutId: args.checkoutId
    })

    const buyerSet = this.activeCheckoutsByBuyer.get(caller.requesterId) ?? new Set<string>()
    if (!buyerSet.has(args.checkoutId) && buyerSet.size >= this.limits.maxConcurrentReservations) {
      this.audit.emit({
        requesterId: caller.requesterId,
        operation: 'checkout_reserve',
        outcome: 'denied',
        checkoutId: args.checkoutId,
        detail: `Buyer exceeded concurrent reservation cap (${this.limits.maxConcurrentReservations}).`
      })
      throw new ResourceSandboxError(
        'RESERVATION_CAP_EXCEEDED',
        `Buyer "${caller.requesterId}" exceeded max ${this.limits.maxConcurrentReservations} concurrent reservations.`
      )
    }

    const result = this.store().adapter.reserveInventory({
      checkoutId: args.checkoutId,
      idempotencyKey: args.idempotencyKey,
      negotiationId: args.negotiationId ?? null,
      fulfillmentMinor: args.fulfillmentMinor,
      taxMinor: args.taxMinor,
      ttlMs: args.ttlMs,
      now: this.nowFn(),
      items: args.items.map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity,
        ...(args.negotiationId && item.negotiatedUnitPriceMinor !== undefined
          ? { negotiatedUnitPriceMinor: item.negotiatedUnitPriceMinor }
          : {})
      }))
    })

    if (result.ok) {
      buyerSet.add(args.checkoutId)
      this.activeCheckoutsByBuyer.set(caller.requesterId, buyerSet)
      this.audit.emit({
        requesterId: caller.requesterId,
        operation: 'checkout_reserve',
        outcome: 'allowed',
        checkoutId: args.checkoutId,
        negotiationId: args.negotiationId ?? null,
        totalMinor: result.totalMinor,
        detail: result.replayed ? 'Replayed idempotent reservation.' : 'Reserved inventory.'
      })
    } else {
      this.audit.emit({
        requesterId: caller.requesterId,
        operation: 'checkout_reserve',
        outcome: 'denied',
        checkoutId: args.checkoutId,
        detail: `Out of stock for ${result.shortages.map((s) => s.variantId).join(', ')}.`
      })
    }
    return result
  }

  /** Tool: `ucp_checkout_request_approval` — extends hold TTL and escalates checkout to owner approval. */
  requestOwnerApproval(
    caller: SandboxCallerContext,
    args: { checkoutId: string; reason?: string; holdTtlMs?: number }
  ): SandboxApprovalRequestResult {
    this.enforceScopeAndRate(caller, 'checkout_request_approval', args.checkoutId)
    const holdExpiresAt = new Date(
      this.nowFn().getTime() + (args.holdTtlMs ?? OWNER_APPROVAL_RESERVATION_TTL_MS)
    ).toISOString()
    this.store().adapter.extendReservation(args.checkoutId, holdExpiresAt)
    const reason = args.reason ?? 'Waiting for store owner approval.'
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'checkout_request_approval',
      outcome: 'escalated',
      checkoutId: args.checkoutId,
      detail: reason
    })
    return {
      status: 'requires_escalation',
      ownerApprovalState: 'pending',
      checkoutId: args.checkoutId,
      holdExpiresAt,
      reason
    }
  }

  /** Tool: `ucp_checkout_complete_mock` — evaluates settlement policy and commits or escalates. */
  completeCheckoutMock(
    caller: SandboxCallerContext,
    args: {
      checkoutId: string
      idempotencyKey: string
      totalMinor: number
      hasCustomNegotiatedTerms?: boolean
      negotiationId?: string | null
      buyerRef: Readonly<Record<string, unknown>>
      fulfillment: Readonly<Record<string, unknown>>
      fulfillmentMinor?: number
      taxMinor?: number
      permalinkUrl: string
      ownerApprovedByAccountId?: string | null
    }
  ): SandboxMockCompleteResult {
    this.enforceScopeAndRate(caller, 'checkout_commit', args.checkoutId)
    const decision = evaluateSettlementPolicy({
      policy: this.store().settlementPolicy,
      totalMinor: args.totalMinor,
      autoAcceptMaxAmount: this.config.autoAcceptMaxAmount,
      hasCustomNegotiatedTerms: args.hasCustomNegotiatedTerms
    })
    if (decision.mode === 'owner_approval' && !args.ownerApprovedByAccountId) {
      return this.requestOwnerApproval(caller, {
        checkoutId: args.checkoutId,
        reason: decision.reason
      })
    }

    const order = this.store().adapter.commitReservation({
      checkoutId: args.checkoutId,
      idempotencyKey: args.idempotencyKey,
      negotiationId: args.negotiationId ?? null,
      buyerRef: args.buyerRef,
      fulfillment: args.fulfillment,
      fulfillmentMinor: args.fulfillmentMinor,
      taxMinor: args.taxMinor,
      paymentHandlerId: 'com.knotport.payment.test_mock',
      paymentTransactionRef: `tx_mock_${args.checkoutId}`,
      settlementMode: args.ownerApprovedByAccountId ? 'owner_approved' : 'auto_accept',
      approvedByAccountId: args.ownerApprovedByAccountId ?? null,
      permalinkUrl: args.permalinkUrl,
      now: this.nowFn()
    })

    this.activeCheckoutsByBuyer.get(caller.requesterId)?.delete(args.checkoutId)
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'checkout_commit',
      outcome: 'allowed',
      checkoutId: args.checkoutId,
      negotiationId: args.negotiationId ?? null,
      orderId: order.order_id,
      totalMinor: order.total_minor,
      detail: `Committed order ${order.order_id} (${order.settlement_mode}).`
    })
    return { status: 'completed', order }
  }

  releaseCheckout(caller: SandboxCallerContext, checkoutId: string): number {
    this.enforceScopeAndRate(caller, 'checkout_release', checkoutId)
    const released = this.store().adapter.releaseReservation(checkoutId)
    this.activeCheckoutsByBuyer.get(caller.requesterId)?.delete(checkoutId)
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'checkout_release',
      outcome: 'allowed',
      checkoutId,
      detail: `Released ${released} reservation row(s).`
    })
    return released
  }

  /** The grant this proxy is scoped to; a store-only proxy has none. */
  get grant(): GrantSandboxScope {
    if (!this.grantScope) {
      throw new ResourceSandboxError('GRANT_INACTIVE', 'This sandbox is not scoped to a grant.')
    }
    return this.grantScope
  }

  /** A grantee's call: resource scope and rate first, then the grant's own bounds. */
  admitGrantInvoke(caller: SandboxCallerContext, call: GrantInvokeCall): Record<string, unknown> {
    this.enforceScopeAndRate(caller, 'grant_invoke')
    return this.grant.admit(caller, call)
  }

  private store(): ReturnType<typeof requireSandboxStore> {
    return requireSandboxStore(this.config)
  }

  private enforceScopeAndRate(
    caller: SandboxCallerContext,
    operation: UcpAuditOperation,
    checkoutId?: string
  ): void {
    enforceSandboxScopeAndRate({
      expectedResourceId: this.config.resourceId,
      caller,
      operation,
      maxRequestsPerMinute: this.limits.maxRequestsPerMinute,
      nowMs: this.nowFn().getTime(),
      rateWindowByRequester: this.rateWindowByRequester,
      audit: this.audit,
      checkoutId
    })
  }
}
