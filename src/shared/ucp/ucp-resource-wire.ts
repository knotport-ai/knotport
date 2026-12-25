// Core UCP types and lazy Zod wire schemas matching `knotport-server` Phase 7a & 7b
// (`docs/api-phase7a.md`, `docs/api-phase7b.md`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const UCP_DEFAULT_VERSION = '2026-08-25'
export const UCP_SUPPORTED_VERSIONS = ['2026-08-25', '2026-04-08'] as const

export const UcpVersionDateWire = lazyZodSchema(() =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD UCP version date')
)

export const ResourceKindWire = lazyZodSchema(() =>
  z.enum(['website', 'database', 'service', 'bot_capability', 'document_collection'])
)
export type ResourceKind = z.infer<typeof ResourceKindWire>

export const VisibilityLevelWire = lazyZodSchema(() =>
  z.enum(['private', 'group', 'contacts', 'unlisted_link', 'public_discoverable'])
)
export type VisibilityLevel = z.infer<typeof VisibilityLevelWire>

export const TransactTierWire = lazyZodSchema(() =>
  z.enum([
    'private',
    'group',
    'contacts',
    'authenticated_knotport',
    'verified_ucp_platform',
    'public'
  ])
)
export type TransactTier = z.infer<typeof TransactTierWire>

export const SettlementPolicyWire = lazyZodSchema(() =>
  z.enum(['owner_approval', 'auto_accept', 'auto_accept_below_threshold'])
)
export type SettlementPolicy = z.infer<typeof SettlementPolicyWire>

/** Input alias supporting both wire `auto_accept_below_threshold` and `auto_accept_under_threshold`. */
export type SettlementPolicyInput = SettlementPolicy | 'auto_accept_under_threshold'

export function normalizeSettlementPolicy(policy: SettlementPolicyInput): SettlementPolicy {
  return policy === 'auto_accept_under_threshold' ? 'auto_accept_below_threshold' : policy
}

export const PaymentModeWire = lazyZodSchema(() => z.enum(['test_mock', 'invoice_offline', 'live']))
export type PaymentMode = z.infer<typeof PaymentModeWire>

export const ResourceStatusWire = lazyZodSchema(() => z.enum(['active', 'paused', 'archived']))
export type ResourceStatus = z.infer<typeof ResourceStatusWire>

export const CustomDomainStatusWire = lazyZodSchema(() => z.enum(['none', 'pending', 'verified']))
export type CustomDomainStatus = z.infer<typeof CustomDomainStatusWire>

export const AccessEventKindWire = lazyZodSchema(() =>
  z.enum(['view', 'discover', 'domain_hit', 'invoke'])
)
export type AccessEventKind = z.infer<typeof AccessEventKindWire>

export const AccessActorKindWire = lazyZodSchema(() => z.enum(['human', 'bot', 'anonymous']))
export type AccessActorKind = z.infer<typeof AccessActorKindWire>

export const ResourceOwnerKindWire = lazyZodSchema(() => z.enum(['account', 'group']))
export type ResourceOwnerKind = z.infer<typeof ResourceOwnerKindWire>

export const UcpServiceDescriptorWire = lazyZodSchema(() =>
  z.object({
    version: UcpVersionDateWire,
    spec: z.string().url().optional(),
    transport: z.enum(['rest', 'mcp', 'a2a', 'embedded']),
    schema: z.string().url().optional(),
    endpoint: z.string().url()
  })
)
export type UcpServiceDescriptor = z.infer<typeof UcpServiceDescriptorWire>

export const UcpCapabilityWire = lazyZodSchema(() =>
  z.object({
    version: UcpVersionDateWire,
    spec: z.string().url().optional(),
    schema: z.string().url().optional(),
    extends: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
    config: z.record(z.string(), z.unknown()).optional()
  })
)
export type UcpCapability = z.infer<typeof UcpCapabilityWire>

export const UcpPaymentHandlerDescriptorWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    version: UcpVersionDateWire,
    spec: z.string().url().optional(),
    schema: z.string().url().optional(),
    config: z.record(z.string(), z.unknown()).optional()
  })
)
export type UcpPaymentHandlerDescriptor = z.infer<typeof UcpPaymentHandlerDescriptorWire>

export const UcpJwkWire = lazyZodSchema(() =>
  z.object({
    kid: z.string().min(1),
    kty: z.enum(['EC', 'OKP']),
    crv: z.string().min(1),
    x: z.string().min(1),
    y: z.string().min(1).optional(),
    use: z.string().optional(),
    alg: z.string().min(1)
  })
)
export type UcpJwk = z.infer<typeof UcpJwkWire>

export const UcpProfileWire = lazyZodSchema(() =>
  z.object({
    ucp: z.object({
      version: UcpVersionDateWire,
      services: z.record(z.string(), z.array(UcpServiceDescriptorWire)).optional().default({}),
      capabilities: z.record(z.string(), z.array(UcpCapabilityWire)).optional().default({}),
      payment_handlers: z
        .record(z.string(), z.array(UcpPaymentHandlerDescriptorWire))
        .optional()
        .default({})
    }),
    keys: z.array(UcpJwkWire).optional().default([]),
    signing_keys: z.array(UcpJwkWire).optional()
  })
)
export type UcpProfile = z.infer<typeof UcpProfileWire>

export const CatalogProductMediaWire = lazyZodSchema(() =>
  z.object({
    url: z.string().url(),
    alt: z.string().optional().default(''),
    type: z.string().optional().default('image')
  })
)
export type CatalogProductMedia = z.infer<typeof CatalogProductMediaWire>

export const StoreVariantPublicWire = lazyZodSchema(() =>
  z.object({
    variant_id: z.string().min(1),
    product_id: z.string().min(1),
    sku: z.string().min(1),
    title: z.string().min(1),
    options: z.record(z.string(), z.string()).optional().default({}),
    currency: z.string().length(3),
    price_minor: z.number().int().min(0),
    quantity_unit_code: z.string().min(1).default('C62'),
    quantity_unit_scale: z.number().int().min(0).max(15).default(0),
    quantity_unit_display: z.string().min(1).default('each'),
    stock_available: z.number().int().min(0),
    stock_reserved: z.number().int().min(0),
    in_stock: z.boolean(),
    active: z.boolean().default(true),
    updated_at: z.string()
  })
)
export type StoreVariantPublic = z.infer<typeof StoreVariantPublicWire>

export const StoreProductPublicWire = lazyZodSchema(() =>
  z.object({
    product_id: z.string().min(1),
    handle: z.string().min(1),
    title: z.string().min(1),
    description: z.string().default(''),
    category: z.string().nullable().optional().default(null),
    media: z.array(CatalogProductMediaWire).optional().default([]),
    policies: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    active: z.boolean().default(true),
    updated_at: z.string(),
    variants: z.array(StoreVariantPublicWire).optional().default([])
  })
)
export type StoreProductPublic = z.infer<typeof StoreProductPublicWire>

export const StoreFulfillmentOptionWire = lazyZodSchema(() =>
  z.object({
    option_id: z.string().min(1),
    method_type: z.enum(['shipping', 'pickup', 'digital']),
    title: z.string().min(1),
    price_minor: z.number().int().min(0),
    currency: z.string().length(3),
    eta_min_days: z.number().int().min(0).nullable().optional().default(null),
    eta_max_days: z.number().int().min(0).nullable().optional().default(null),
    location_label: z.string().nullable().optional().default(null),
    active: z.boolean().default(true)
  })
)
export type StoreFulfillmentOption = z.infer<typeof StoreFulfillmentOptionWire>

export const CatalogSnapshotWire = lazyZodSchema(() =>
  z.object({
    schema_version: z.literal('1.0'),
    resource_id: z.string().min(1),
    currency: z.string().length(3),
    generated_at: z.string(),
    products: z.array(StoreProductPublicWire),
    fulfillment_options: z.array(StoreFulfillmentOptionWire).optional().default([]),
    /** SHA-256 of the canonical payload; integrity against a digest known separately, not origin. */
    content_digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    /** No host signing keys exist yet, so no snapshot claims a signature. */
    signature_status: z.literal('unsigned')
  })
)
export type CatalogSnapshot = z.infer<typeof CatalogSnapshotWire>

export const NetworkResourceWire = lazyZodSchema(() =>
  z.object({
    resource_id: z.string().min(1),
    owner_kind: ResourceOwnerKindWire,
    owner_account_id: z.string().min(1),
    owner_conversation_id: z.string().nullable().optional().default(null),
    resource_slug: z.string().min(1),
    resource_kind: ResourceKindWire,
    title: z.string().min(1).max(120),
    summary: z.string().max(1000).optional().default(''),
    category: z.string().nullable().optional().default(null),
    tags: z.array(z.string()).optional().default([]),
    assigned_bot_ids: z.array(z.string()).optional().default([]),
    visibility_tier: VisibilityLevelWire,
    transact_tier: TransactTierWire,
    settlement_policy: SettlementPolicyWire,
    auto_accept_max_amount: z.number().int().min(0).nullable().optional().default(null),
    currency: z.string().length(3).default('USD'),
    payment_mode: PaymentModeWire.optional().default('test_mock'),
    catalog_edge_cache_enabled: z.boolean().optional().default(false),
    status: ResourceStatusWire.optional().default('active'),
    version: z.number().int().min(1).optional().default(1),
    canonical_uri: z.string().optional(),
    https_url: z.string().url().optional(),
    ucp_profile_url: z.string().url().optional(),
    custom_domain: z.string().nullable().optional(),
    custom_domain_status: CustomDomainStatusWire.optional(),
    custom_domain_verification_token: z.string().nullable().optional(),
    custom_domain_verified_at: z.string().nullable().optional(),
    dns_target: z.string().nullable().optional(),
    view_count: z.number().int().min(0).nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    capabilities: z.array(z.string()).optional(),
    published_at: z.string().nullable().optional().default(null),
    created_at: z.string().optional(),
    updated_at: z.string().optional()
  })
)
export type NetworkResource = z.infer<typeof NetworkResourceWire>

export const VerifyCustomDomainResultWire = lazyZodSchema(() =>
  z.object({
    resource_id: z.string().min(1),
    custom_domain: z.string().min(1),
    custom_domain_status: CustomDomainStatusWire,
    custom_domain_verified_at: z.string().nullable().optional().default(null),
    verified: z.boolean(),
    txt_verified: z.boolean(),
    cname_verified: z.boolean(),
    dns_target: z.string().min(1),
    verification_token: z.string().min(1),
    txt_record_host: z.string().min(1),
    message: z.string()
  })
)
export type VerifyCustomDomainResult = z.infer<typeof VerifyCustomDomainResultWire>

export const ResourceAnalyticsSummaryWire = lazyZodSchema(() =>
  z.object({
    total_views: z.number().int().min(0),
    unique_visitors: z.number().int().min(0),
    search_appearances: z.number().int().min(0),
    domain_hits: z.number().int().min(0),
    agent_calls: z.number().int().min(0),
    human_views: z.number().int().min(0),
    bot_views: z.number().int().min(0).optional().default(0),
    anonymous_views: z.number().int().min(0).optional().default(0),
    last_24h_views: z.number().int().min(0)
  })
)
export type ResourceAnalyticsSummary = z.infer<typeof ResourceAnalyticsSummaryWire>

export const ResourceAnalyticsDailyBucketWire = lazyZodSchema(() =>
  z.object({
    date: z.string().min(1),
    views: z.number().int().min(0),
    search_appearances: z.number().int().min(0),
    invocations: z.number().int().min(0)
  })
)
export type ResourceAnalyticsDailyBucket = z.infer<typeof ResourceAnalyticsDailyBucketWire>

export const ResourceAnalyticsEventItemWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    event_kind: AccessEventKindWire,
    actor_kind: AccessActorKindWire,
    referrer_domain: z.string().nullable().optional().default(null),
    created_at: z.string().min(1)
  })
)
export type ResourceAnalyticsEventItem = z.infer<typeof ResourceAnalyticsEventItemWire>

export const ResourceAnalyticsWire = lazyZodSchema(() =>
  z.object({
    resource_id: z.string().min(1),
    days: z.number().int().min(1),
    summary: ResourceAnalyticsSummaryWire,
    daily: z.array(ResourceAnalyticsDailyBucketWire),
    recent_events: z.array(ResourceAnalyticsEventItemWire)
  })
)
export type ResourceAnalytics = z.infer<typeof ResourceAnalyticsWire>
export type UcpResourceAnalytics = ResourceAnalytics
