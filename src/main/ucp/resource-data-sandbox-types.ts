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
  | 'STORE_UNAVAILABLE'
  | 'GRANT_INACTIVE'
  | 'OPERATION_NOT_ALLOWED'
  | 'INPUT_REJECTED'
  | 'EGRESS_NOT_ALLOWED'
  | 'QUOTA_EXHAUSTED'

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
  | 'grant_invoke'
  | 'grant_binding'
  | 'grant_teardown'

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
  grantId?: string | null
  totalMinor?: number | null
  detail: string
}>

/** One grant's bounds as the grantee's runtime enforces them, beside the server's own checks. */
export type GrantSandboxTerms = {
  grantId: string
  status: string
  expiresAt: string | null
  accessMode: 'pull' | 'invoke' | 'both'
  allowedOperations: readonly string[]
  allowedEgressDomains: readonly string[]
  remainingDailyQuota: number | null
  remainingTotalQuota: number | null
}

export type ResourceSandboxConfig = {
  resourceId: string
  /** The store a seller's UCP tools read and reserve; absent for a grant-only proxy. */
  adapter?: StoreDbAdapter
  settlementPolicy?: SettlementPolicyInput
  /** Set for a grantee's runtime binding: calls are admitted only within this grant. */
  grant?: GrantSandboxTerms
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
