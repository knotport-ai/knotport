// CLI handlers for `knotport network publish`, `list`, `search`, `discover`, `inspect`, and `unpublish`.
// Inline `--content` goes to the app, which stages it in its own data folder; the CLI writes no files.
import { randomUUID } from 'node:crypto'
import { isValidResourceSlug } from '../../shared/ucp/ucp-address'
import {
  deriveSlugFromFilePath,
  deriveSlugFromText,
  deriveTitleFromFilePath,
  normalizeResourceKindInput,
  normalizeSettlementInput,
  normalizeVisibilityInput,
  resolvePublishedResourceAddresses
} from '../../shared/ucp/ucp-resource-defaults'
import {
  validateCustomDomainHostname,
  type DiscoveryItem,
  type NetworkResource
} from '../../shared/ucp/ucp-wire'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  assertNotConfinedSession,
  booleanFlag,
  deriveSummaryFromContent,
  deriveTitleFromContent,
  DISCOVER_SCOPES,
  formatPublishedSummary,
  formatResourceList,
  parseIntFlag,
  parseOwnerKind,
  parseThresholdMinor,
  resolvePublishInputs,
  stringFlag
} from './network-format'
import {
  handleNetworkInspect,
  handleNetworkUnpublish,
  handleNetworkUpdate,
  handleNetworkVerifyDomain
} from './network-inspect'
import {
  artifactDiscoverParams,
  formatArtifactDiscoveryList,
  handleNetworkArtifactPublish,
  handleNetworkVersions,
  wantsArtifactPublish
} from './network-artifact-publish'
import { NETWORK_GRANT_HANDLERS } from './network-grants'
import { NETWORK_NEGOTIATE_HANDLERS } from './network-negotiate'
import { resolveCliPublishTaxonomy } from './network-publish-taxonomy'
import { handleNetworkSpacePublish } from './network-space-publish'

type PublishRpcResult = {
  resource: NetworkResource
  binding: {
    resourceId: string
    localPathOrDsn: string
    schemaAdapter: string
    readOnlyCacheEnabled: boolean
  } | null
}

const handleNetworkPublish: CommandHandler = async (ctx) => {
  if (wantsArtifactPublish(ctx)) {
    return handleNetworkArtifactPublish(ctx)
  }
  assertNotConfinedSession()

  const { resolvedContentFile, contentText, ...paths } = await resolvePublishInputs(ctx)
  const resolvedLocalPath = paths.resolvedLocalPath
  const rawTitle = stringFlag(ctx, 'title')
  const title =
    rawTitle ??
    (resolvedLocalPath
      ? deriveTitleFromFilePath(resolvedLocalPath)
      : resolvedContentFile
        ? deriveTitleFromFilePath(resolvedContentFile)
        : contentText
          ? deriveTitleFromContent(contentText)
          : '')

  if (!title) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Provide --file <path>, --path <path>, --content <text>, or --title <title> to publish a resource.'
    )
  }

  const rawSlug = stringFlag(ctx, 'slug')
  const slug = rawSlug
    ? rawSlug.toLowerCase()
    : resolvedLocalPath
      ? deriveSlugFromFilePath(resolvedLocalPath)
      : deriveSlugFromText(title, { ensureValid: true })

  if (!isValidResourceSlug(slug)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --slug "${slug}": must be 3–63 lowercase letters, digits, or hyphens and cannot use a reserved name.`
    )
  }

  const ownerKind = parseOwnerKind(stringFlag(ctx, 'owner-kind'))
  const groupSlug = stringFlag(ctx, 'group-slug')
  const ownerHandle = stringFlag(ctx, 'owner-handle')
  if (ownerKind === 'group' && !groupSlug) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing required --group-slug when --owner-kind is "group".'
    )
  }

  const taxonomy = resolveCliPublishTaxonomy(ctx, {
    resolvedLocalPath,
    hasInlineContent: contentText !== undefined
  })

  const rawVisibility = stringFlag(ctx, 'visibility')
  // Nothing becomes publicly discoverable unless asked for; an unlisted link reaches only who has it.
  const visibility = rawVisibility
    ? normalizeVisibilityInput(rawVisibility)
    : ownerKind === 'group'
      ? 'group'
      : 'unlisted_link'

  if (!visibility) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --visibility "${rawVisibility}": expected public, public_discoverable, friends, contacts, group, unlisted, lan, or private.`
    )
  }

  const rawSettlement = stringFlag(ctx, 'settlement')
  const settlementPolicy = rawSettlement
    ? normalizeSettlementInput(rawSettlement)
    : 'owner_approval'

  if (!settlementPolicy) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --settlement "${rawSettlement}": expected owner_approval, auto_accept, or auto_accept_below_threshold.`
    )
  }

  const currency = (stringFlag(ctx, 'currency') ?? 'USD').toUpperCase()
  const isService = taxonomy.category === 'service'
  const thresholdMinor =
    isService && settlementPolicy === 'auto_accept_below_threshold'
      ? parseThresholdMinor(stringFlag(ctx, 'threshold'))
      : null

  const summary =
    stringFlag(ctx, 'description') ??
    stringFlag(ctx, 'summary') ??
    (contentText ? deriveSummaryFromContent(contentText) : '')
  const rawDomain = stringFlag(ctx, 'domain')
  let customDomain: string | undefined
  if (rawDomain) {
    const validated = validateCustomDomainHostname(rawDomain)
    if (!validated.ok) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Invalid --domain "${rawDomain}": ${validated.error}`
      )
    }
    customDomain = validated.domain
  }

  const payload = {
    owner_kind: ownerKind,
    ...(ownerKind === 'group' && groupSlug ? { group_slug: groupSlug } : {}),
    client_operation_id: randomUUID(),
    resource_slug: slug,
    resource_kind: taxonomy.wireKind,
    title,
    summary,
    category: taxonomy.category,
    tags: taxonomy.tags,
    metadata: taxonomy.metadata,
    capabilities: taxonomy.metadata.capabilities,
    assigned_bot_ids: [],
    visibility_tier: visibility,
    settlement_policy: isService ? settlementPolicy : ('owner_approval' as const),
    auto_accept_max_amount: thresholdMinor,
    currency,
    payment_mode: 'test_mock' as const,
    catalog_edge_cache_enabled: isService ? booleanFlag(ctx, 'edge-cache') : false,
    ...(customDomain ? { custom_domain: customDomain } : {}),
    ...(resolvedLocalPath
      ? { localPathOrDsn: resolvedLocalPath }
      : contentText !== undefined
        ? { inlineContent: contentText }
        : {})
  }

  const response = await ctx.client.call<PublishRpcResult>('ucp.resources.publish', payload)
  const addresses = resolvePublishedResourceAddresses(response.result.resource, {
    ownerKind,
    ownerHandle,
    groupSlug
  })

  const enrichedResponse = {
    ...response,
    result: {
      ...response.result,
      canonicalUri: addresses.canonicalUri,
      httpsUrl: addresses.httpsUrl,
      ucpProfileUrl: addresses.ucpProfileUrl
    }
  }

  printResult(enrichedResponse, ctx.json, formatPublishedSummary)
}

const handleNetworkList: CommandHandler = async (ctx) => {
  const response = await ctx.client.call<NetworkResource[]>('ucp.resources.list')
  printResult(response, ctx.json, formatResourceList)
}

const handleNetworkDiscover: CommandHandler = async (ctx) => {
  const q = stringFlag(ctx, 'query')
  const rawKind = stringFlag(ctx, 'type') ?? stringFlag(ctx, 'kind')
  const kind = rawKind ? normalizeResourceKindInput(rawKind) : undefined
  if (rawKind && !kind) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --type/--kind "${rawKind}": expected page, docs, files, store, booking, saas_api, or skill_mcp.`
    )
  }
  const rawScope = stringFlag(ctx, 'scope')?.toLowerCase()
  if (rawScope && !DISCOVER_SCOPES.has(rawScope)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --scope "${rawScope}": expected public, contacts, groups, or all.`
    )
  }
  const tag = stringFlag(ctx, 'tag')
  const capability = stringFlag(ctx, 'capability')
  const category = stringFlag(ctx, 'category')
  const onlineOnly = booleanFlag(ctx, 'online-only')
  const limit = parseIntFlag(ctx, 'limit', 1, 100)
  const offset = parseIntFlag(ctx, 'offset', 0)

  const params = {
    ...(q ? { q } : {}),
    ...(kind ? { kind } : {}),
    ...(tag ? { tag } : {}),
    ...(capability ? { capability } : {}),
    ...(category ? { category } : {}),
    ...(rawScope ? { scope: rawScope as 'public' | 'contacts' | 'groups' | 'all' } : {}),
    ...(onlineOnly ? { onlineOnly: true } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {}),
    ...artifactDiscoverParams(ctx)
  }

  const response = await ctx.client.call<DiscoveryItem[]>('ucp.resources.discover', params)
  printResult(response, ctx.json, formatArtifactDiscoveryList)
}

export const NETWORK_HANDLERS: Record<string, CommandHandler> = {
  'network publish': handleNetworkPublish,
  'network list': handleNetworkList,
  'network search': handleNetworkDiscover,
  'network discover': handleNetworkDiscover,
  'network inspect': handleNetworkInspect,
  'network update': handleNetworkUpdate,
  'network verify-domain': handleNetworkVerifyDomain,
  'network unpublish': handleNetworkUnpublish,
  'network space-publish': handleNetworkSpacePublish,
  'network versions': handleNetworkVersions,
  ...NETWORK_NEGOTIATE_HANDLERS,
  ...NETWORK_GRANT_HANDLERS
}
