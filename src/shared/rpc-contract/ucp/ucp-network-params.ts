// Params for buyer inspect and negotiation, share links, the seller's checkout read and the node ID.
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const ResourceRef = () => z.string().trim().min(1).max(512)
const Id = () => z.string().trim().min(1).max(128)

export const UcpNegotiationItemParams = lazyZodSchema(() =>
  z.object({
    variant_id: Id(),
    sku: Id().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().min(1),
    proposed_unit_price_minor: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional()
  })
)

export const UcpInspectResourceParams = lazyZodSchema(() =>
  z.object({
    address: ResourceRef(),
    token: z.string().trim().min(1).max(256).optional(),
    requiredCapability: Id().optional(),
    /** For a site outside Knotport, also return its well-known documents as served (untrusted). */
    includeDocuments: z.boolean().optional()
  })
)

export const UcpStartNegotiationParams = lazyZodSchema(() =>
  z.object({
    address: ResourceRef(),
    intent: z.string().trim().min(1).max(1_000),
    items: z.array(UcpNegotiationItemParams).min(1).max(50),
    token: z.string().trim().min(1).max(256).optional()
  })
)

export const UcpNegotiationRefParams = lazyZodSchema(() =>
  z.object({ resource: ResourceRef(), negotiationId: Id() })
)

export const UcpNegotiationDecisionParams = lazyZodSchema(() =>
  z.object({
    resource: ResourceRef(),
    negotiationId: Id(),
    message: z.string().max(1_000).optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)

export const UcpNegotiationCounterParams = lazyZodSchema(() =>
  z.object({
    resource: ResourceRef(),
    negotiationId: Id(),
    items: z.array(UcpNegotiationItemParams).min(1).max(50),
    message: z.string().max(1_000).optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)

export const UcpShareLinkCreateParams = lazyZodSchema(() =>
  z.object({
    resourceId: Id(),
    label: z.string().trim().max(120).optional(),
    canNegotiate: z.boolean().optional(),
    canOrder: z.boolean().optional(),
    maxUses: z.number().int().min(1).max(100_000).optional(),
    expiresInDays: z.number().int().min(1).max(365).optional()
  })
)

export const UcpShareLinkRevokeParams = lazyZodSchema(() =>
  z.object({ resourceId: Id(), tokenId: Id() })
)

export const UcpCheckoutGetParams = lazyZodSchema(() =>
  z.object({ checkoutId: Id(), resourceId: Id().optional() })
)
