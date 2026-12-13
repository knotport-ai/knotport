// CLI handlers for `knotport network inspect`, `verify-domain`, and `unpublish`.
import { resolvePublishedResourceAddresses } from '../../shared/ucp/ucp-resource-defaults'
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
  formatDomainVerification,
  formatInspectedResource,
  stringFlag
} from './network-format'

export const handleNetworkInspect: CommandHandler = async (ctx) => {
  const target = stringFlag(ctx, 'target') ?? stringFlag(ctx, 'id')
  if (!target) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing required resource ID or Knotport Network address (e.g. res_... or knotport://handle/slug).'
    )
  }
  const token = stringFlag(ctx, 'token')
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
