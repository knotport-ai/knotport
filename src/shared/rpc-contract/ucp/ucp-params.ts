import * as z from 'zod'
import {
  ARTIFACT_KINDS,
  ARTIFACT_RISK_TIERS,
  ARTIFACT_TRANSPORTS
} from '../../network/artifact-envelope'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { UcpPublishResourceInputWire, UcpUpdateResourceInputWire } from '../../ucp/ucp-wire'

export const UcpResourceIdParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128)
  })
)

export const UcpResourceAnalyticsParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128),
    days: z.union([z.literal(7), z.literal(14), z.literal(30)]).optional()
  })
)

/** At most one local source: a path on this computer, or inline text the host stages in its own
 *  data folder (never the caller's working directory). */
export const UcpPublishResourceParams = lazyZodSchema(() =>
  UcpPublishResourceInputWire.extend({
    localPathOrDsn: z.string().min(1).max(2_048).optional(),
    inlineContent: z.string().min(1).max(512_000).optional(),
    schemaAdapter: z.string().min(1).max(128).optional()
  }).refine((value) => !(value.localPathOrDsn && value.inlineContent), {
    message: 'Pass either localPathOrDsn or inlineContent, not both.',
    path: ['inlineContent']
  })
)

export const UcpUpdateResourceParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128),
    patch: UcpUpdateResourceInputWire
  })
)

export const UcpDiscoverResourcesParams = lazyZodSchema(() =>
  z.object({
    q: z.string().max(256).optional(),
    kind: z.string().max(64).optional(),
    capability: z.string().max(128).optional(),
    tag: z.string().max(64).optional(),
    category: z.string().max(80).optional(),
    scope: z.enum(['public', 'contacts', 'groups', 'all']).optional(),
    onlineOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional(),
    artifactKind: z.enum(ARTIFACT_KINDS).optional(),
    transport: z.enum(ARTIFACT_TRANSPORTS).optional(),
    inputSchemaHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    outputSchemaHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    maxRiskTier: z.enum(ARTIFACT_RISK_TIERS).optional()
  })
)

export const UcpResolveUriParams = lazyZodSchema(() =>
  z.object({
    uri: z.string().trim().min(1).max(512),
    token: z.string().trim().min(1).max(256).optional()
  })
)

export const UcpApproveCheckoutParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128),
    checkoutId: z.string().trim().min(1).max(128),
    note: z.string().max(1_000).optional()
  })
)

export const UcpDeclineCheckoutParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128),
    checkoutId: z.string().trim().min(1).max(128),
    reason: z.string().max(1_000).optional()
  })
)

export const UcpStoreListProductsParams = lazyZodSchema(() =>
  z.object({
    resourceId: z.string().trim().min(1).max(128),
    query: z.string().max(256).optional(),
    category: z.string().max(80).optional(),
    inStockOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional()
  })
)
