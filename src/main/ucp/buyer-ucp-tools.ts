// Buyer-side UCP discovery, inspection, negotiation, and checkout tool handlers
// callable by a user's own Bot when acting as a buyer on behalf of its owner.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { formatUcpAddress, parseUcpAddress } from '../../shared/ucp/ucp-address'
import {
  computeUcpCapabilityIntersection,
  type CapabilityIntersectionResult
} from '../../shared/ucp/ucp-intersection'
import type {
  CheckoutSession,
  DiscoveryItem,
  NegotiationEvent,
  NegotiationSession,
  OrderRecord,
  ResolvedResource,
  UcpProfile
} from '../../shared/ucp/ucp-wire'
import type { SyncAuth } from '../people/people-sync-client'
import {
  UcpCloudRequestError,
  type UcpCloudClient,
  type UcpDiscoverQuery
} from './ucp-cloud-client'
import {
  BUYER_UCP_TOOL_DEFINITIONS,
  BuyerCheckoutCreateArgsSchema,
  BuyerDiscoverResourcesArgsSchema,
  BuyerInspectResourceArgsSchema,
  BuyerStartNegotiationArgsSchema,
  buildDefaultBuyerPlatformProfile,
  type BuyerCheckoutCreateArgs,
  type BuyerDiscoverResourcesArgs,
  type BuyerInspectResourceArgs,
  type BuyerStartNegotiationArgs,
  type BuyerUcpToolName
} from './buyer-ucp-tool-schemas'

export * from './buyer-ucp-tool-schemas'

export type BuyerUcpToolError = {
  ok: false
  code: string
  message: string
  statusCode?: number
  retryAfterSeconds?: number | null
}

export type BuyerUcpToolResult<T> = ({ ok: true } & T) | BuyerUcpToolError

export type BuyerUcpRequestSigner = (input: {
  method: 'POST'
  path: string
  body: Record<string, unknown>
  idempotencyKey: string
}) => Promise<Record<string, string>> | Record<string, string>

export type BuyerUcpToolsDeps = {
  cloud: UcpCloudClient
  resolveAuth: () => Promise<SyncAuth>
  resolveOptionalAuth?: () => Promise<SyncAuth | { baseUrl: string; accessToken?: string }>
  buyerProfileUri?: string
  platformProfile?: () => UcpProfile
  signRequest?: BuyerUcpRequestSigner
  generateIdempotencyKey?: () => string
}

function toToolError(error: unknown): BuyerUcpToolError {
  if (error instanceof UcpCloudRequestError) {
    return {
      ok: false,
      code: error.errorCode ?? `HTTP_${error.statusCode}`,
      message: error.serverMessage ?? error.message,
      statusCode: error.statusCode,
      retryAfterSeconds: error.retryAfterSeconds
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
    code: 'UCP_TOOL_ERROR',
    message: error instanceof Error ? error.message : String(error)
  }
}

export function createBuyerUcpTools(deps: BuyerUcpToolsDeps) {
  const getPlatformProfile = deps.platformProfile ?? buildDefaultBuyerPlatformProfile
  const nextIdempotencyKey = deps.generateIdempotencyKey ?? (() => `ucp_buyer_${randomUUID()}`)
  const buyerProfileUri = deps.buyerProfileUri ?? 'https://knotport.com/.well-known/ucp'

  async function resolveReadAuth(): Promise<SyncAuth | { baseUrl: string; accessToken?: string }> {
    if (deps.resolveOptionalAuth) {
      return deps.resolveOptionalAuth()
    }
    return deps.resolveAuth()
  }

  async function buildMutationHeaders(
    path: string,
    body: Record<string, unknown>,
    explicitKey?: string
  ): Promise<Record<string, string>> {
    const idempotencyKey = explicitKey ?? nextIdempotencyKey()
    const baseHeaders: Record<string, string> = {
      'idempotency-key': idempotencyKey,
      'ucp-agent': `profile="${buyerProfileUri}"`,
      'x-ucp-platform-profile': JSON.stringify(getPlatformProfile())
    }
    if (!deps.signRequest) {
      return baseHeaders
    }
    const signedHeaders = await deps.signRequest({
      method: 'POST',
      path,
      body,
      idempotencyKey
    })
    return { ...baseHeaders, ...signedHeaders }
  }

  async function ucp_discover_resources(
    rawArgs: BuyerDiscoverResourcesArgs = {}
  ): Promise<BuyerUcpToolResult<{ items: DiscoveryItem[] }>> {
    try {
      const args = BuyerDiscoverResourcesArgsSchema.parse(rawArgs)
      const auth = await resolveReadAuth()
      const query: UcpDiscoverQuery = {
        ...(args.query ? { q: args.query } : {}),
        ...args.filters
      }
      const items = await deps.cloud.discover(auth, query)
      return { ok: true, items }
    } catch (error) {
      return toToolError(error)
    }
  }

  async function ucp_inspect_resource(rawArgs: BuyerInspectResourceArgs): Promise<
    BuyerUcpToolResult<{
      canonicalUri: string
      httpsUrl: string
      resolved: ResolvedResource
      manifest: UcpProfile
      intersection: CapabilityIntersectionResult
    }>
  > {
    try {
      const args = BuyerInspectResourceArgsSchema.parse(rawArgs)
      const parsed = parseUcpAddress(args.address)
      if (!parsed.ok) {
        return { ok: false, code: parsed.code, message: parsed.message }
      }
      const formatted = formatUcpAddress(parsed.address)
      const auth = await resolveReadAuth()
      const token = args.token ?? parsed.address.token
      const resolved = await deps.cloud.resolveUri(auth, formatted.knotportUri, token)
      const manifest = token
        ? await deps.cloud.fetchUcpProfile(auth, resolved.ucp_profile_url, token)
        : await deps.cloud.fetchUcpProfile(auth, resolved.ucp_profile_url)
      const intersection = computeUcpCapabilityIntersection({
        businessProfile: manifest,
        platformProfile: getPlatformProfile(),
        requiredCapability: args.requiredCapability,
        continueUrl: resolved.https_url
      })
      return {
        ok: true,
        canonicalUri: resolved.canonical_uri,
        httpsUrl: resolved.https_url,
        resolved,
        manifest,
        intersection
      }
    } catch (error) {
      return toToolError(error)
    }
  }

  async function ucp_start_negotiation(rawArgs: BuyerStartNegotiationArgs): Promise<
    BuyerUcpToolResult<{
      resourceId: string
      negotiation: NegotiationSession
      events: NegotiationEvent[]
    }>
  > {
    try {
      const args = BuyerStartNegotiationArgsSchema.parse(rawArgs)
      const parsed = parseUcpAddress(args.address)
      if (!parsed.ok) {
        return { ok: false, code: parsed.code, message: parsed.message }
      }
      const formatted = formatUcpAddress(parsed.address)
      const auth = await deps.resolveAuth()
      const resolved = await deps.cloud.resolveUri(
        auth,
        formatted.knotportUri,
        args.token ?? parsed.address.token
      )
      const resourceId = resolved.resource.resource_id
      const payload: Record<string, unknown> = {
        client_operation_id: randomUUID(),
        message_text: args.intent,
        proposed_line_items: args.items.map((item) => ({
          item_id: item.variant_id,
          title: item.title ?? item.sku ?? item.variant_id,
          quantity: item.quantity,
          ...(item.sku ? { sku: item.sku } : {}),
          ...(item.proposed_unit_price_minor !== undefined
            ? { unit_price_minor: item.proposed_unit_price_minor }
            : {}),
          ...(item.currency ? { currency: item.currency } : {})
        }))
      }
      const path = `/ucp/v1/r/${encodeURIComponent(resourceId)}/negotiations`
      const headers = await buildMutationHeaders(path, payload, args.idempotencyKey)
      const response = await deps.cloud.startNegotiation(auth, resourceId, payload, headers)
      return {
        ok: true,
        resourceId,
        negotiation: response.negotiation,
        events: response.events
      }
    } catch (error) {
      return toToolError(error)
    }
  }

  async function ucp_checkout_create(rawArgs: BuyerCheckoutCreateArgs): Promise<
    BuyerUcpToolResult<{
      resourceId: string
      checkout: CheckoutSession
      order: OrderRecord | null
    }>
  > {
    try {
      const args = BuyerCheckoutCreateArgsSchema.parse(rawArgs)
      const parsed = parseUcpAddress(args.address)
      if (!parsed.ok) {
        return { ok: false, code: parsed.code, message: parsed.message }
      }
      const formatted = formatUcpAddress(parsed.address)
      const auth = await deps.resolveAuth()
      const resolved = await deps.cloud.resolveUri(
        auth,
        formatted.knotportUri,
        args.token ?? parsed.address.token
      )
      const resourceId = resolved.resource.resource_id
      const payload: Record<string, unknown> = {
        client_operation_id: randomUUID(),
        line_items: args.lineItems.map((item) => ({
          item_id: item.variant_id,
          title: item.title ?? item.sku ?? item.variant_id,
          quantity: item.quantity,
          unit_price_minor: item.unit_price_minor ?? 0
        })),
        ...(args.negotiationId ? { negotiation_id: args.negotiationId } : {}),
        ...(args.agreedTermsHash ? { agreed_terms_hash: args.agreedTermsHash } : {}),
        ...(args.buyer ? { buyer: args.buyer } : {}),
        ...(args.fulfillment ? { fulfillment: args.fulfillment } : {})
      }
      const path = `/ucp/v1/r/${encodeURIComponent(resourceId)}/checkout-sessions`
      const headers = await buildMutationHeaders(path, payload, args.idempotencyKey)
      const response = await deps.cloud.createCheckout(auth, resourceId, payload, headers)
      return {
        ok: true,
        resourceId,
        checkout: response.checkout,
        order: response.order
      }
    } catch (error) {
      return toToolError(error)
    }
  }

  const handlers = {
    ucp_discover_resources,
    ucp_inspect_resource,
    ucp_start_negotiation,
    ucp_checkout_create
  }

  async function invokeTool(
    name: BuyerUcpToolName,
    rawArgs: unknown
  ): Promise<BuyerUcpToolResult<Record<string, unknown>>> {
    try {
      switch (name) {
        case 'ucp_discover_resources':
          return await ucp_discover_resources(BuyerDiscoverResourcesArgsSchema.parse(rawArgs ?? {}))
        case 'ucp_inspect_resource':
          return await ucp_inspect_resource(BuyerInspectResourceArgsSchema.parse(rawArgs))
        case 'ucp_start_negotiation':
          return await ucp_start_negotiation(BuyerStartNegotiationArgsSchema.parse(rawArgs))
        case 'ucp_checkout_create':
          return await ucp_checkout_create(BuyerCheckoutCreateArgsSchema.parse(rawArgs))
      }
    } catch (error) {
      return toToolError(error)
    }
  }

  return {
    definitions: BUYER_UCP_TOOL_DEFINITIONS,
    handlers,
    invokeTool,
    ...handlers
  }
}

export type BuyerUcpToolkit = ReturnType<typeof createBuyerUcpTools>
