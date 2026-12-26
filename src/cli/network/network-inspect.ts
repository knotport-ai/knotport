// CLI handlers for `knotport network inspect`, `update`, `verify-domain`, and `unpublish`.
import {
  normalizeSettlementInput,
  normalizeVisibilityInput,
  resolvePublishedResourceAddresses
} from '../../shared/ucp/ucp-resource-defaults'
import type {
  NetworkResource,
  ResolvedResource,
  ResourceAnalytics,
  VerifyCustomDomainResult
} from '../../shared/ucp/ucp-wire'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  assertNotConfinedSession,
  booleanFlag,
  formatDomainVerification,
  formatInspectedResource,
  parseTags,
  parseThresholdMinor,
  stringFlag
} from './network-format'

type InspectManifestResult = {
  canonicalUri: string
  httpsUrl: string
  manifest: { ucp: { version: string; capabilities: Record<string, unknown> } }
  intersection: { capabilities?: Record<string, unknown> } & Record<string, unknown>
}

type ExternalInspectResult = {
  kind: 'external'
  origin: string
  ucp: { status: string }
  agentCard: { status: string }
  summary: {
    name?: string
    capabilities: { name: string }[]
    skills: { id: string }[]
    endpoints: string[]
  }
}

/** A site outside Knotport: what its well-known documents claim, labelled as its own words. */
function formatExternalManifest(result: ExternalInspectResult): string {
  const { summary } = result
  return [
    `Well-known documents of ${result.origin} (untrusted, as the site describes itself)`,
    `UCP profile: ${result.ucp.status} | Agent card: ${result.agentCard.status}`,
    ...(summary.name ? [`Name: ${summary.name}`] : []),
    `Capabilities: ${summary.capabilities.map((entry) => entry.name).join(', ') || 'none'}`,
    `Skills: ${summary.skills.map((entry) => entry.id).join(', ') || 'none'}`,
    `Endpoints: ${summary.endpoints.join(', ') || 'none'}`
  ].join('\n')
}

const isExternalResult = (
  result: InspectManifestResult | ExternalInspectResult
): result is ExternalInspectResult => 'kind' in result && result.kind === 'external'

function formatManifest(result: InspectManifestResult | ExternalInspectResult): string {
  if (isExternalResult(result)) {
    return formatExternalManifest(result)
  }
  const offered = Object.keys(result.manifest.ucp.capabilities)
  const shared = Object.keys(result.intersection.capabilities ?? {})
  return [
    `UCP profile of ${result.canonicalUri} (${result.httpsUrl})`,
    `Version: ${result.manifest.ucp.version}`,
    `Offers: ${offered.length > 0 ? offered.join(', ') : 'no capabilities'}`,
    `Usable from here: ${shared.length > 0 ? shared.join(', ') : 'none'}`
  ].join('\n')
}

export const handleNetworkInspect: CommandHandler = async (ctx) => {
  const target = stringFlag(ctx, 'target') ?? stringFlag(ctx, 'id')
  if (!target) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing required resource ID or Knotport Network address (e.g. res_... or knotport://handle/slug).'
    )
  }
  const token = stringFlag(ctx, 'token')
  // A site outside Knotport has no listing to resolve, only its well-known documents.
  const external =
    /^https:\/\//i.test(target) && !/^https:\/\/(?:www\.)?knotport\.com(?:[/?#]|$)/i.test(target)
  if (booleanFlag(ctx, 'manifest') || external) {
    const capability = stringFlag(ctx, 'capability')
    const response = await ctx.client.call<InspectManifestResult | ExternalInspectResult>(
      'ucp.resources.inspect',
      {
        address: target,
        ...(token ? { token } : {}),
        ...(capability ? { requiredCapability: capability } : {})
      }
    )
    printResult(response, ctx.json, formatManifest)
    return
  }
  const isAddress = /^(?:knotport:\/\/|https?:\/\/)/i.test(target)
  if (isAddress) {
    const response = await ctx.client.call<ResolvedResource>('ucp.resources.resolve', {
      uri: target,
      ...(token ? { token } : {})
    })
    printResult(
      {
        ...response,
        result: {
          ...response.result,
          canonicalUri: response.result.canonical_uri,
          httpsUrl: response.result.https_url,
          ucpProfileUrl: response.result.ucp_profile_url,
          hostOnline: response.result.host_online
        }
      },
      ctx.json,
      formatInspectedResource
    )
    return
  }

  const response = await ctx.client.call<NetworkResource>('ucp.resources.get', {
    resourceId: target
  })
  let analytics: ResourceAnalytics | null = null
  try {
    const analyticsResp = await ctx.client.call<ResourceAnalytics>('ucp.resources.analytics', {
      resourceId: target,
      days: 7
    })
    analytics = analyticsResp.result
  } catch {
    // Non-owner or offline hosts may not have analytics available; show base inspect data cleanly.
  }
  const addresses = resolvePublishedResourceAddresses(response.result)
  printResult(
    {
      ...response,
      result: {
        resource: response.result,
        canonicalUri: addresses.canonicalUri,
        httpsUrl: addresses.httpsUrl,
        ucpProfileUrl: addresses.ucpProfileUrl,
        ...(analytics ? { analytics } : {})
      }
    },
    ctx.json,
    formatInspectedResource
  )
}

/** Only the fields given change; visibility and settlement take the same names as publish. */
export const handleNetworkUpdate: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const resourceId = stringFlag(ctx, 'id')
  if (!resourceId) {
    throw new RuntimeClientError('invalid_argument', 'Missing required resource id.')
  }
  const rawVisibility = stringFlag(ctx, 'visibility')
  const visibility = rawVisibility ? normalizeVisibilityInput(rawVisibility) : undefined
  if (rawVisibility && !visibility) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --visibility "${rawVisibility}": expected public, friends, contacts, group, unlisted, lan, or private.`
    )
  }
  const rawSettlement = stringFlag(ctx, 'settlement')
  const settlement = rawSettlement ? normalizeSettlementInput(rawSettlement) : undefined
  if (rawSettlement && !settlement) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --settlement "${rawSettlement}": expected owner_approval, auto_accept, or auto_accept_below_threshold.`
    )
  }
  const title = stringFlag(ctx, 'title')
  const summary = stringFlag(ctx, 'description') ?? stringFlag(ctx, 'summary')
  const rawTags = stringFlag(ctx, 'tags')
  const rawThreshold = stringFlag(ctx, 'threshold')
  const patch = {
    ...(title ? { title } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(rawTags !== undefined ? { tags: parseTags(rawTags) } : {}),
    ...(visibility ? { visibility_tier: visibility } : {}),
    ...(settlement ? { settlement_policy: settlement } : {}),
    ...(rawThreshold !== undefined
      ? { auto_accept_max_amount: parseThresholdMinor(rawThreshold) }
      : {})
  }
  if (Object.keys(patch).length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Nothing to update: pass --title, --description, --tags, --visibility, --settlement, or --threshold.'
    )
  }
  const response = await ctx.client.call<NetworkResource>('ucp.resources.update', {
    resourceId,
    patch
  })
  printResult(
    response,
    ctx.json,
    (updated) =>
      `Updated "${updated.title}" (${updated.resource_id}) | Visibility: ${updated.visibility_tier}`
  )
}

export const handleNetworkVerifyDomain: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const resourceId = stringFlag(ctx, 'id')
  if (!resourceId) {
    throw new RuntimeClientError('invalid_argument', 'Missing required resource id.')
  }
  const response = await ctx.client.call<VerifyCustomDomainResult>('ucp.resources.verifyDomain', {
    resourceId
  })
  printResult(response, ctx.json, formatDomainVerification)
}

export const handleNetworkUnpublish: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const resourceId = stringFlag(ctx, 'id')
  if (!resourceId) {
    throw new RuntimeClientError('invalid_argument', 'Missing required resource id.')
  }
  const response = await ctx.client.call<NetworkResource>('ucp.resources.archive', { resourceId })
  printResult(
    response,
    ctx.json,
    (archived) => `Unpublished "${archived.title}" (${archived.resource_id})`
  )
}
