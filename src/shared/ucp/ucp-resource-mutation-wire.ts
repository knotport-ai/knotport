// Wire schemas for publishing, updating, and minting unlisted tokens on Knotport Network resources.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  CatalogSnapshotWire,
  PaymentModeWire,
  ResourceKindWire,
  ResourceOwnerKindWire,
  ResourceStatusWire,
  SettlementPolicyWire,
  TransactTierWire,
  VisibilityLevelWire
} from './ucp-resource-wire'

export const UcpPublishResourceInputWire = lazyZodSchema(() =>
  z.object({
    owner_kind: ResourceOwnerKindWire,
    owner_conversation_id: z.string().min(1).nullable().optional(),
    group_slug: z.string().min(3).max(63).optional(),
    client_operation_id: z.string().min(1),
    resource_slug: z.string().min(3).max(63),
    resource_kind: ResourceKindWire,
    title: z.string().trim().min(1).max(120),
    summary: z.string().max(1000).optional().default(''),
    category: z.string().max(80).nullable().optional(),
    tags: z.array(z.string().max(40)).max(20).optional().default([]),
    assigned_bot_ids: z.array(z.string().min(1)).max(16).optional().default([]),
    visibility_tier: VisibilityLevelWire.optional().default('private'),
    transact_tier: TransactTierWire.optional(),
    settlement_policy: SettlementPolicyWire.optional().default('owner_approval'),
    auto_accept_max_amount: z.number().int().min(0).nullable().optional(),
    currency: z.string().length(3).optional().default('USD'),
    payment_mode: PaymentModeWire.optional().default('test_mock'),
    catalog_edge_cache_enabled: z.boolean().optional().default(false),
    custom_domain: z.string().max(253).nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    capabilities: z.array(z.string().max(120)).max(32).optional()
  })
)
export type UcpPublishResourceInput = z.infer<typeof UcpPublishResourceInputWire>

export const UnlistedTokenCreatedWire = lazyZodSchema(() =>
  z.object({
    token_id: z.string().min(1),
    resource_id: z.string().min(1),
    label: z.string().optional().default(''),
    token: z.string().min(1),
    share_uri: z.string().min(1),
    share_https_url: z.string().url(),
    can_read: z.boolean(),
    can_negotiate: z.boolean(),
    can_order: z.boolean(),
    max_order_amount: z.number().int().min(0).nullable().optional().default(null),
    max_uses: z.number().int().min(1).nullable().optional().default(null),
    expires_at: z.string().nullable().optional().default(null),
    created_at: z.string()
  })
)
export type UnlistedTokenCreated = z.infer<typeof UnlistedTokenCreatedWire>

/** A share link as listed for its owner: never the token itself, which is shown once at creation. */
export const UnlistedTokenViewWire = lazyZodSchema(() =>
  z.object({
    token_id: z.string().min(1),
    resource_id: z.string().min(1),
    label: z.string().optional().default(''),
    can_read: z.boolean(),
    can_negotiate: z.boolean(),
    can_order: z.boolean(),
    max_order_amount: z.number().int().min(0).nullable().optional().default(null),
    max_uses: z.number().int().min(1).nullable().optional().default(null),
    use_count: z.number().int().min(0).optional().default(0),
    expires_at: z.string().nullable().optional().default(null),
    revoked_at: z.string().nullable().optional().default(null),
    created_at: z.string()
  })
)
export type UnlistedTokenView = z.infer<typeof UnlistedTokenViewWire>

export type MintUnlistedTokenInput = {
  label?: string
  can_read?: boolean
  can_negotiate?: boolean
  can_order?: boolean
  max_order_amount?: number | null
  max_uses?: number | null
  expires_in_secs?: number | null
  expires_at?: string | null
}

export const UcpUpdateResourceInputWire = lazyZodSchema(() =>
  z.object({
    title: z.string().trim().min(1).max(120).optional(),
    summary: z.string().max(1000).optional(),
    category: z.string().max(80).nullable().optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
    assigned_bot_ids: z.array(z.string().min(1)).max(16).optional(),
    visibility_tier: VisibilityLevelWire.optional(),
    transact_tier: TransactTierWire.optional(),
    settlement_policy: SettlementPolicyWire.optional(),
    auto_accept_max_amount: z.number().int().min(0).nullable().optional(),
    currency: z.string().length(3).optional(),
    payment_mode: PaymentModeWire.optional(),
    status: ResourceStatusWire.optional(),
    catalog_edge_cache_enabled: z.boolean().optional(),
    catalog_edge_cache: CatalogSnapshotWire.nullable().optional(),
    custom_domain: z.string().max(253).nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    capabilities: z.array(z.string().max(120)).max(32).optional()
  })
)
export type UcpUpdateResourceInput = z.infer<typeof UcpUpdateResourceInputWire>
