// Seller-side UCP publishing helper and Zod schema so Bots and Agents can publish
// Content (page/docs/files) or Services (store/booking/saas_api/skill_mcp) without manual UI clicks,
// and `network_publish`, which publishes anything as a machine artifact through the gated RPC.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  buildPublishTaxonomyMetadata,
  getDefaultDeliveryInterfaces,
  inferPublishTargetFromPath,
  mapPublishTargetToWireKind,
  mergePublishTaxonomyTags,
  normalizePublishTypeInput
} from '../../shared/ucp/publish-taxonomy'
import { isValidResourceSlug } from '../../shared/ucp/ucp-address'
import {
  deriveSlugFromFilePath,
  deriveSlugFromText,
  deriveTitleFromFilePath,
  normalizeSettlementInput,
  normalizeVisibilityInput,
  resolvePublishedResourceAddresses
} from '../../shared/ucp/ucp-resource-defaults'
import type { NetworkResource, ResourceOwnerKind } from '../../shared/ucp/ucp-wire'
import type { LocalResourceBinding } from './local-resource-bindings'
import { NETWORK_PUBLISH_TOOL_DEFINITION } from './network-publish-tool'
import { UcpCloudRequestError } from './ucp-cloud-client'
import type { PublishResourceWithBindingInput, UcpService } from './ucp-service'

export const SELLER_UCP_TOOL_NAMES = ['ucp_publish_resource', 'network_publish'] as const
export type SellerUcpToolName = (typeof SELLER_UCP_TOOL_NAMES)[number]

export const PublishResourceFromAgentArgsSchema = lazyZodSchema(() =>
  z
    .object({
      localPath: z.string().trim().min(1).max(2_048).optional(),
      title: z.string().trim().min(1).max(120).optional(),
      slug: z.string().trim().min(3).max(63).optional(),
      summary: z.string().max(1_000).optional(),
      kind: z.string().trim().min(1).max(64).optional(),
      visibility: z.string().trim().min(1).max(64).optional(),
      settlement: z.string().trim().min(1).max(64).optional(),
      autoAcceptMaxAmountMinor: z.number().int().min(0).nullable().optional(),
      currency: z.string().trim().length(3).optional(),
      ownerKind: z.enum(['account', 'group']).optional(),
      groupSlug: z.string().trim().min(3).max(63).optional(),
      ownerHandle: z.string().trim().min(3).max(30).optional(),
      ownerConversationId: z.string().trim().min(1).nullable().optional(),
      assignedBotIds: z.array(z.string().trim().min(1)).max(16).optional(),
      tags: z.array(z.string().max(40)).max(20).optional(),
      edgeCacheEnabled: z.boolean().optional(),
      schemaAdapter: z.string().trim().min(1).max(128).optional()
    })
    .refine((value) => Boolean(value.localPath || value.title), {
      message: 'Provide at least localPath or title to publish a resource.'
    })
)
export type PublishResourceFromAgentArgs = z.infer<typeof PublishResourceFromAgentArgsSchema>

export const SELLER_UCP_TOOL_DEFINITIONS = [
  {
    name: 'ucp_publish_resource' as const,
    description:
      'Publish a local file, store database, website, or tool directly to the Knotport Network and return its canonical knotport:// and https://knotport.com/ addresses.',
    inputSchema: PublishResourceFromAgentArgsSchema
  },
  NETWORK_PUBLISH_TOOL_DEFINITION
] as const

export type SellerUcpToolError = {
  ok: false
  code: string
  message: string
  statusCode?: number
}

export type PublishResourceFromAgentResult =
  | {
      ok: true
      resource: NetworkResource
      binding: LocalResourceBinding | null
      canonicalUri: string | null
      httpsUrl: string | null
      ucpProfileUrl: string | null
    }
  | SellerUcpToolError

export type PublishResourceFromAgentOptions = {
  defaultOwnerKind?: ResourceOwnerKind
  defaultOwnerHandle?: string
  defaultGroupSlug?: string
  generateOperationId?: () => string
}

function toSellerToolError(error: unknown): SellerUcpToolError {
  if (error instanceof UcpCloudRequestError) {
    return {
      ok: false,
      code: error.errorCode ?? `HTTP_${error.statusCode}`,
      message: error.serverMessage ?? error.message,
      statusCode: error.statusCode
    }
  }
  if (error instanceof z.ZodError) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENTS',
      message: error.issues
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ')
    }
  }
  return {
    ok: false,
    code: 'UCP_PUBLISH_ERROR',
    message: error instanceof Error ? error.message : String(error)
  }
}

/** Validates agent arguments, infers missing defaults from localPath/title, and publishes via UcpService. */
export async function publishResourceFromAgent(
  service: Pick<UcpService, 'publishResource'>,
  rawArgs: unknown,
  options?: PublishResourceFromAgentOptions
): Promise<PublishResourceFromAgentResult> {
  try {
    const args = PublishResourceFromAgentArgsSchema.parse(rawArgs)
    const ownerKind = args.ownerKind ?? options?.defaultOwnerKind ?? 'account'
    const groupSlug = args.groupSlug ?? options?.defaultGroupSlug
    const ownerHandle = args.ownerHandle ?? options?.defaultOwnerHandle

    if (ownerKind === 'group' && !groupSlug) {
      return {
        ok: false,
        code: 'INVALID_ARGUMENTS',
        message: 'groupSlug is required when ownerKind is "group".'
      }
    }

    const title = args.title ?? (args.localPath ? deriveTitleFromFilePath(args.localPath) : '')
    if (!title) {
      return {
        ok: false,
        code: 'INVALID_ARGUMENTS',
        message: 'Could not derive a display title; provide title explicitly.'
      }
    }

    const slug = args.slug
      ? args.slug.toLowerCase()
      : args.localPath
        ? deriveSlugFromFilePath(args.localPath)
        : deriveSlugFromText(title, { ensureValid: true })

    if (!isValidResourceSlug(slug)) {
      return {
        ok: false,
        code: 'INVALID_SLUG',
        message: `Slug "${slug}" must be 3–63 lowercase letters, digits, or hyphens and cannot use a reserved name.`
      }
    }

    const inferred = args.localPath ? inferPublishTargetFromPath(args.localPath) : null
    const parsedType = args.kind ? normalizePublishTypeInput(args.kind) : null
    if (args.kind && !parsedType) {
      return {
        ok: false,
        code: 'INVALID_KIND',
        message: `Unsupported resource kind "${args.kind}". Expected page, docs, files, store, booking, saas_api, or skill_mcp.`
      }
    }

    const publishCategory = parsedType?.category ?? inferred?.category ?? 'service'
    const publishSubtype = parsedType?.subtype ?? inferred?.subtype ?? 'store'
    const deliveryInterfaces =
      parsedType?.defaultInterfaces ??
      (parsedType
        ? getDefaultDeliveryInterfaces(publishCategory, publishSubtype)
        : (inferred?.deliveryInterfaces ??
          getDefaultDeliveryInterfaces(publishCategory, publishSubtype)))
    const resourceKind = mapPublishTargetToWireKind(publishCategory, publishSubtype)
    const taxonomyMetadata = buildPublishTaxonomyMetadata({
      category: publishCategory,
      subtype: publishSubtype,
      deliveryInterfaces
    })

    const visibility = args.visibility
      ? normalizeVisibilityInput(args.visibility)
      : ownerKind === 'group'
        ? 'group'
        : 'private'

    if (!visibility) {
      return {
        ok: false,
        code: 'INVALID_VISIBILITY',
        message: `Unsupported visibility "${args.visibility}". Expected private, unlisted_link, contacts_only, group_only, or public_discoverable.`
      }
    }

    const settlementPolicy = args.settlement
      ? normalizeSettlementInput(args.settlement)
      : 'owner_approval'

    if (!settlementPolicy) {
      return {
        ok: false,
        code: 'INVALID_SETTLEMENT',
        message: `Unsupported settlement policy "${args.settlement}". Expected owner_approval, auto_accept, or auto_accept_below_threshold.`
      }
    }

    const operationId = options?.generateOperationId ? options.generateOperationId() : randomUUID()

    const payload: PublishResourceWithBindingInput = {
      owner_kind: ownerKind,
      owner_conversation_id: args.ownerConversationId ?? null,
      ...(ownerKind === 'group' && groupSlug ? { group_slug: groupSlug } : {}),
      client_operation_id: operationId,
      resource_slug: slug,
      resource_kind: resourceKind,
      title,
      summary: args.summary ?? '',
      tags: mergePublishTaxonomyTags(args.tags, {
        category: publishCategory,
        subtype: publishSubtype,
        deliveryInterfaces
      }),
      metadata: taxonomyMetadata,
      capabilities: taxonomyMetadata.capabilities,
      assigned_bot_ids: args.assignedBotIds ?? [],
      visibility_tier: visibility,
      settlement_policy: settlementPolicy,
      auto_accept_max_amount:
        settlementPolicy === 'auto_accept_below_threshold'
          ? (args.autoAcceptMaxAmountMinor ?? null)
          : null,
      currency: (args.currency ?? 'USD').toUpperCase(),
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: args.edgeCacheEnabled ?? false,
      ...(args.localPath ? { localPathOrDsn: args.localPath } : {}),
      ...(args.schemaAdapter ? { schemaAdapter: args.schemaAdapter } : {})
    }

    const { resource, binding } = await service.publishResource(payload)
    const addresses = resolvePublishedResourceAddresses(resource, {
      ownerKind,
      ownerHandle,
      groupSlug
    })

    return {
      ok: true,
      resource,
      binding,
      ...addresses
    }
  } catch (error) {
    return toSellerToolError(error)
  }
}
