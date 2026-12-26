// UCP commerce wire schemas (negotiations, checkouts, orders, discovery, resource mutations)
// matching `knotport-server` Phase 7a & 7b (`docs/api-phase7a.md`, `docs/api-phase7b.md`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { discoveryArtifactFields } from '../network/artifact-registry-wire'
import {
  CatalogSnapshotWire,
  CustomDomainStatusWire,
  NetworkResourceWire,
  ResourceKindWire,
  SettlementPolicyWire,
  UcpCapabilityWire,
  UcpVersionDateWire
} from './ucp-resource-wire'

export const NegotiationStateWire = lazyZodSchema(() =>
  z.enum([
    'open',
    'offer_pending',
    'counter_pending',
    'owner_approval_pending',
    'agreed',
    'checkout_created',
    'completed',
    'declined',
    'rejected',
    'withdrawn',
    'expired',
    'canceled'
  ])
)
export type NegotiationState = z.infer<typeof NegotiationStateWire>

export const CheckoutLineItemWire = lazyZodSchema(() =>
  z.object({
    variant_id: z.string().min(1),
    sku: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    quantity: z.number().int().min(1),
    unit_price_minor: z.number().int().min(0),
    line_total_minor: z.number().int().min(0),
    currency: z.string().length(3)
  })
)
export type CheckoutLineItem = z.infer<typeof CheckoutLineItemWire>

export const CheckoutTotalWire = lazyZodSchema(() =>
  z.object({
    type: z.enum(['subtotal', 'discount', 'fulfillment', 'tax', 'total']),
    amount_minor: z.number().int()
  })
)
export type CheckoutTotal = z.infer<typeof CheckoutTotalWire>

export const CheckoutMessageWire = lazyZodSchema(() =>
  z.object({
    type: z.enum(['error', 'warning', 'info']),
    code: z.string().min(1),
    severity: z.enum(['recoverable', 'unrecoverable']).optional(),
    path: z.string().optional(),
    content: z.string()
  })
)
export type CheckoutMessage = z.infer<typeof CheckoutMessageWire>

export const NegotiationEventWire = lazyZodSchema(() =>
  z.object({
    event_id: z.string().min(1),
    negotiation_id: z.string().min(1),
    round_number: z.number().int().min(0),
    event_kind: z.enum([
      'opened',
      'offer',
      'counter_offer',
      'accept',
      'decline',
      'withdraw',
      'owner_approve',
      'owner_decline'
    ]),
    actor_role: z.enum(['buyer', 'seller', 'seller_bot', 'seller_owner']).optional(),
    proposed_line_items: z.array(CheckoutLineItemWire).optional().default([]),
    message_text: z.string().optional().default(''),
    created_at: z.string()
  })
)
export type NegotiationEvent = z.infer<typeof NegotiationEventWire>

export const NegotiationSessionWire = lazyZodSchema(() =>
  z.object({
    negotiation_id: z.string().min(1),
    resource_id: z.string().min(1),
    conversation_id: z.string().nullable().optional().default(null),
    requester_kind: z.enum(['knotport_account', 'external_platform']),
    requester_account_id: z.string().nullable().optional().default(null),
    requester_profile_uri: z.string().min(1),
    requester_display_name: z.string().optional().default(''),
    negotiated_ucp_version: UcpVersionDateWire,
    active_capabilities: z.record(z.string(), z.array(UcpCapabilityWire)).optional().default({}),
    state: NegotiationStateWire,
    current_round: z.number().int().min(0).default(0),
    max_rounds: z.number().int().min(1).default(10),
    latest_offer: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    agreed_terms: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    agreed_terms_hash: z.string().nullable().optional().default(null),
    checkout_id: z.string().nullable().optional().default(null),
    order_id: z.string().nullable().optional().default(null),
    version: z.number().int().min(1).default(1),
    expires_at: z.string(),
    created_at: z.string().optional(),
    updated_at: z.string().optional()
  })
)
export type NegotiationSession = z.infer<typeof NegotiationSessionWire>

export const CheckoutStatusWire = lazyZodSchema(() =>
  z.enum([
    'incomplete',
    'requires_escalation',
    'ready_for_complete',
    'complete_in_progress',
    'completed',
    'canceled'
  ])
)
export type CheckoutStatus = z.infer<typeof CheckoutStatusWire>

export const OwnerApprovalStateWire = lazyZodSchema(() =>
  z.enum(['pending', 'approved', 'declined'])
)
export type OwnerApprovalState = z.infer<typeof OwnerApprovalStateWire>

export const CheckoutSessionWire = lazyZodSchema(() =>
  z.object({
    checkout_id: z.string().min(1),
    resource_id: z.string().min(1),
    negotiation_id: z.string().nullable().optional().default(null),
    status: CheckoutStatusWire,
    settlement_policy: SettlementPolicyWire.optional().default('owner_approval'),
    owner_approval_state: OwnerApprovalStateWire.nullable().optional().default(null),
    approved_by_account_id: z.string().nullable().optional().default(null),
    currency: z.string().length(3).default('USD'),
    line_items: z.array(CheckoutLineItemWire).default([]),
    totals: z.array(CheckoutTotalWire).default([]),
    total_minor: z.number().int().min(0).default(0),
    buyer: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    fulfillment: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    messages: z.array(CheckoutMessageWire).optional().default([]),
    payment_handler_id: z.string().nullable().optional().default(null),
    payment_auth_ref: z.string().nullable().optional().default(null),
    order_id: z.string().nullable().optional().default(null),
    continue_url: z.string().url().nullable().optional().default(null),
    expires_at: z.string(),
    created_at: z.string().optional(),
    updated_at: z.string().optional()
  })
)
export type CheckoutSession = z.infer<typeof CheckoutSessionWire>

export const OrderStatusWire = lazyZodSchema(() =>
  z.enum(['confirmed', 'fulfilling', 'fulfilled', 'canceled', 'refunded'])
)
export type OrderStatus = z.infer<typeof OrderStatusWire>

export const OrderSettlementModeWire = lazyZodSchema(() =>
  z.enum(['auto_accept', 'owner_approved'])
)
export type OrderSettlementMode = z.infer<typeof OrderSettlementModeWire>

export const OrderRecordWire = lazyZodSchema(() =>
  z.object({
    order_id: z.string().min(1),
    checkout_id: z.string().min(1),
    idempotency_key: z.string().min(1),
    negotiation_id: z.string().nullable().optional().default(null),
    buyer_ref: z.record(z.string(), z.unknown()),
    currency: z.string().length(3),
    line_items: z.array(CheckoutLineItemWire),
    fulfillment: z.record(z.string(), z.unknown()),
    totals: z.array(CheckoutTotalWire),
    total_minor: z.number().int().min(0),
    payment_handler_id: z.string().min(1),
    payment_transaction_ref: z.string().min(1),
    settlement_mode: OrderSettlementModeWire,
    approved_by_account_id: z.string().nullable().optional().default(null),
    status: OrderStatusWire,
    permalink_url: z.string().min(1),
    created_at: z.string(),
    updated_at: z.string()
  })
)
export type OrderRecord = z.infer<typeof OrderRecordWire>

export const DiscoveryItemWire = lazyZodSchema(() =>
  z.object({
    resource_id: z.string().min(1),
    canonical_uri: z.string().min(1),
    https_url: z.string().url(),
    ucp_profile_url: z.string().url(),
    owner_display_name: z.string().optional().default(''),
    resource_kind: ResourceKindWire,
    title: z.string(),
    summary: z.string().optional().default(''),
    category: z.string().nullable().optional().default(null),
    tags: z.array(z.string()).optional().default([]),
    capabilities: z.array(z.string()).optional().default([]),
    transports: z.array(z.string()).optional().default([]),
    currency: z.string().nullable().optional().default(null),
    host_online: z.boolean().optional().default(false),
    custom_domain: z.string().nullable().optional(),
    custom_domain_status: CustomDomainStatusWire.optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    ...discoveryArtifactFields()
  })
)
export type DiscoveryItem = z.infer<typeof DiscoveryItemWire>

export const EffectivePermissionsWire = lazyZodSchema(() =>
  z.object({
    can_read: z.boolean(),
    can_negotiate: z.boolean(),
    can_order: z.boolean(),
    max_order_amount: z.number().int().min(0).nullable().optional().default(null)
  })
)
export type EffectivePermissions = z.infer<typeof EffectivePermissionsWire>

export const ResolvedResourceWire = lazyZodSchema(() =>
  z.object({
    resource: NetworkResourceWire,
    canonical_uri: z.string().min(1),
    https_url: z.string().url(),
    ucp_profile_url: z.string().url(),
    host_online: z.boolean().optional().default(false),
    effective_permissions: EffectivePermissionsWire.optional(),
    catalog_edge_cache: CatalogSnapshotWire.nullable().optional().default(null)
  })
)
export type ResolvedResource = z.infer<typeof ResolvedResourceWire>

export * from './ucp-resource-mutation-wire'
