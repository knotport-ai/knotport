// HTTP client helpers for `knotport-server` Phase 7a (`/v1/cloud/network/resources`,
// `/v1/network/discover`, `/v1/network/resolve`) and Phase 7b (`/ucp/v1/r/:resource_id/*`).
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { parseServiceError, parseServiceErrorMessage } from '../../shared/conversations/people-wire'
import {
  DiscoveryItemWire,
  NetworkResourceWire,
  ResolvedResourceWire,
  ResourceAnalyticsWire,
  UcpProfileWire,
  UnlistedTokenCreatedWire,
  VerifyCustomDomainResultWire,
  type DiscoveryItem,
  type MintUnlistedTokenInput,
  type NetworkResource,
  type ResolvedResource,
  type ResourceAnalytics,
  type UcpProfile,
  type UcpPublishResourceInput,
  type UcpUpdateResourceInput,
  type UnlistedTokenCreated,
  type VerifyCustomDomainResult
} from '../../shared/ucp/ucp-wire'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-client'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { SyncAuth } from '../people/people-sync-client'
import { createUcpCloudCommerceMethods, type UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import {
  buildPublishResourceWirePayload,
  buildUpdateResourceWirePayload,
  parseResourceResponse
} from './ucp-cloud-wire-normalize'

const REQUEST_TIMEOUT_MS = 15_000
const PUBLIC_CANONICAL_ORIGIN = 'https://knotport.com'
const enc = encodeURIComponent

export class UcpCloudRequestError extends KnotportCloudRequestError {
  constructor(
    statusCode: number,
    errorCode: string | undefined,
    public readonly retryAfterSeconds: number | null,
    public readonly serverMessage: string | null = null
  ) {
    super(statusCode, errorCode)
    this.name = 'UcpCloudRequestError'
  }
}

const ResourceListEnvelopeWire = lazyZodSchema(() =>
  z.object({ resources: z.array(NetworkResourceWire) })
)
const DiscoverEnvelopeWire = lazyZodSchema(() => z.object({ items: z.array(DiscoveryItemWire) }))

function retryAfterHeader(response: Response): number | null {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isInteger(seconds) && seconds > 0 ? seconds : null
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}

export type UcpDiscoverQuery = {
  q?: string
  kind?: string
  capability?: string
  tag?: string
  category?: string
  scope?: 'public' | 'contacts' | 'groups' | 'all'
  onlineOnly?: boolean
  limit?: number
  offset?: number
}

export type UcpCloudClient = ReturnType<typeof createUcpCloudClient>

export function createUcpCloudClient(fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
  async function call(
    auth: UcpCloudCallAuth,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<unknown> {
    const headers: Record<string, string> = { ...extraHeaders }
    if (auth.accessToken) {
      headers.authorization = `Bearer ${auth.accessToken}`
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
    }
    const response = await fetchImpl(`${auth.baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) {
      const rawBody = await readJson(response)
      const { code, retryAfterSeconds } = parseServiceError(rawBody)
      throw new UcpCloudRequestError(
        response.status,
        code ?? undefined,
        retryAfterSeconds ?? retryAfterHeader(response),
        parseServiceErrorMessage(rawBody)
      )
    }
    return readJson(response)
  }

  return {
    publishResource: async (
      auth: SyncAuth,
      input: UcpPublishResourceInput
    ): Promise<NetworkResource> =>
      parseResourceResponse(
        await call(
          auth,
          'POST',
          '/v1/cloud/network/resources',
          buildPublishResourceWirePayload(input)
        )
      ),

    listResources: async (auth: SyncAuth): Promise<NetworkResource[]> =>
      ResourceListEnvelopeWire.parse(await call(auth, 'GET', '/v1/cloud/network/resources'))
        .resources,

    getResource: async (auth: SyncAuth, resourceId: string): Promise<NetworkResource> =>
      parseResourceResponse(
        await call(auth, 'GET', `/v1/cloud/network/resources/${enc(resourceId)}`)
      ),

    updateResource: async (
      auth: SyncAuth,
      resourceId: string,
      patch: UcpUpdateResourceInput
    ): Promise<NetworkResource> =>
      parseResourceResponse(
        await call(
          auth,
          'PATCH',
          `/v1/cloud/network/resources/${enc(resourceId)}`,
          buildUpdateResourceWirePayload(patch)
        )
      ),

    archiveResource: async (auth: SyncAuth, resourceId: string): Promise<NetworkResource> =>
      parseResourceResponse(
        await call(auth, 'DELETE', `/v1/cloud/network/resources/${enc(resourceId)}`)
      ),

    verifyCustomDomain: async (
      auth: SyncAuth,
      resourceId: string
    ): Promise<VerifyCustomDomainResult> =>
      VerifyCustomDomainResultWire.parse(
        await call(auth, 'POST', `/v1/cloud/network/resources/${enc(resourceId)}/verify-domain`)
      ),

    getResourceAnalytics: async (
      auth: SyncAuth,
      resourceId: string,
      days: 7 | 14 | 30 = 7
    ): Promise<ResourceAnalytics> =>
      ResourceAnalyticsWire.parse(
        await call(
          auth,
          'GET',
          `/v1/cloud/network/resources/${enc(resourceId)}/analytics?days=${days}`
        )
      ),

    mintUnlistedToken: async (
      auth: SyncAuth,
      resourceId: string,
      input: MintUnlistedTokenInput = {}
    ): Promise<UnlistedTokenCreated> =>
      UnlistedTokenCreatedWire.parse(
        await call(auth, 'POST', `/v1/cloud/network/resources/${enc(resourceId)}/tokens`, input)
      ),

    revokeUnlistedToken: async (
      auth: SyncAuth,
      resourceId: string,
      tokenId: string
    ): Promise<void> => {
      await call(
        auth,
        'DELETE',
        `/v1/cloud/network/resources/${enc(resourceId)}/tokens/${enc(tokenId)}`
      )
    },

    discover: async (
      auth: UcpCloudCallAuth,
      query: UcpDiscoverQuery = {}
    ): Promise<DiscoveryItem[]> => {
      const params = new URLSearchParams()
      if (query.q) {
        params.set('q', query.q)
      }
      if (query.kind) {
        params.set('kind', query.kind)
      }
      if (query.capability) {
        params.set('capability', query.capability)
      }
      if (query.tag) {
        params.set('tag', query.tag)
      }
      if (query.category) {
        params.set('category', query.category)
      }
      if (query.scope) {
        params.set('scope', query.scope)
      }
      if (query.onlineOnly) {
        params.set('online_only', 'true')
      }
      if (query.limit !== undefined) {
        params.set('limit', String(query.limit))
      }
      if (query.offset !== undefined) {
        params.set('offset', String(query.offset))
      }
      const qs = params.size > 0 ? `?${params.toString()}` : ''
      return DiscoverEnvelopeWire.parse(await call(auth, 'GET', `/v1/network/discover${qs}`)).items
    },

    resolveUri: async (
      auth: UcpCloudCallAuth,
      uri: string,
      token?: string
    ): Promise<ResolvedResource> => {
      const params = new URLSearchParams({ uri })
      if (token) {
        params.set('token', token)
      }
      return ResolvedResourceWire.parse(
        await call(auth, 'GET', `/v1/network/resolve?${params.toString()}`)
      )
    },

    fetchUcpProfile: async (
      auth: UcpCloudCallAuth,
      ucpProfileUrl: string,
      token?: string
    ): Promise<UcpProfile> => {
      const parsed = new URL(ucpProfileUrl)
      // Rewrite canonical https://knotport.com URLs onto the configured server origin for local/dev hosts.
      if (parsed.origin === PUBLIC_CANONICAL_ORIGIN) {
        const targetOrigin = new URL(auth.baseUrl).origin
        if (targetOrigin !== PUBLIC_CANONICAL_ORIGIN) {
          const rewritten = new URL(`${parsed.pathname}${parsed.search}`, targetOrigin)
          parsed.href = rewritten.href
        }
      }
      if (token && !parsed.searchParams.has('token')) {
        parsed.searchParams.set('token', token)
      }
      const headers: Record<string, string> = { accept: 'application/json' }
      if (auth.accessToken) {
        headers.authorization = `Bearer ${auth.accessToken}`
      }
      const response = await fetchImpl(parsed.toString(), {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
      if (!response.ok) {
        const rawBody = await readJson(response)
        const { code, retryAfterSeconds } = parseServiceError(rawBody)
        throw new UcpCloudRequestError(
          response.status,
          code ?? undefined,
          retryAfterSeconds ?? retryAfterHeader(response),
          parseServiceErrorMessage(rawBody)
        )
      }
      return UcpProfileWire.parse(await readJson(response))
    },

    ...createUcpCloudCommerceMethods(call)
  }
}
