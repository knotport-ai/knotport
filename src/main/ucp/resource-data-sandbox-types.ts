// Types and error classes for `ResourceDataSandboxProxy`.
import type {
  CheckoutLineItem,
  CheckoutTotal,
  OrderRecord,
  SettlementPolicyInput
} from '../../shared/ucp/ucp-wire'
import type { SettlementEvaluationDecision, StoreDbAdapter } from './store-db-adapter'

export type SandboxErrorCode =
  | 'RESOURCE_SCOPE_MISMATCH'
  | 'RATE_LIMITED'
  | 'QUANTITY_BOUND_EXCEEDED'
  | 'LINE_ITEM_BOUND_EXCEEDED'
  | 'RESERVATION_CAP_EXCEEDED'
  | 'OWNER_APPROVAL_REQUIRED'

export class ResourceSandboxError extends Error {
  constructor(
    public readonly code: SandboxErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ResourceSandboxError'
  }
}

export type UcpAuditOperation =
  | 'catalog_query'
  | 'quote_create'
  | 'checkout_reserve'
  | 'checkout_request_approval'
  | 'checkout_commit'
  | 'checkout_release'

export type UcpAuditRecord = Readonly<{
  auditId: string
  timestamp: string
  resourceId: string
  requesterId: string
  operation: UcpAuditOperation
  outcome: 'allowed' | 'denied' | 'escalated'
  checkoutId?: string | null
  negotiationId?: string | null
  orderId?: string | null
  totalMinor?: number | null
  detail: string
}>

export type ResourceSandboxConfig = {
  resourceId: string
  adapter: StoreDbAdapter
  settlementPolicy: SettlementPolicyInput
  autoAcceptMaxAmount?: number | null
  maxQuantityPerLine?: number
  maxLineItemsPerCheckout?: number
  maxConcurrentReservationsPerBuyer?: number
  maxCatalogPageLimit?: number
  maxRequestsPerMinute?: number
  onAudit?: (record: UcpAuditRecord) => void
  now?: () => Date
}

export type SandboxCallerContext = {
  resourceId: string
  requesterId: string
  requesterDisplayName?: string
}

export type SandboxLineItemInput = {
  variantId: string
  quantity: number
  /** Intentionally ignored unless `negotiationId` is present; prevents client price spoofing. */
  clientUnitPriceMinor?: number
  negotiatedUnitPriceMinor?: number
}

export type SandboxQuoteResult = {
  resourceId: string
  currency: string
  lineItems: CheckoutLineItem[]
  totals: CheckoutTotal[]
  totalMinor: number
  settlementDecision: SettlementEvaluationDecision
}

export type SandboxApprovalRequestResult = {
  status: 'requires_escalation'
  ownerApprovalState: 'pending'
  checkoutId: string
  holdExpiresAt: string
  reason: string
}

export type SandboxMockCompleteResult =
  | { status: 'completed'; order: OrderRecord }
  | SandboxApprovalRequestResult
