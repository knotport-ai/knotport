// Buyer inspect and negotiation, share links, and the seller's read of a checkout, over one cloud client.
// Profile reads go through `fetchUcpProfile`, which sends credentials to the Knotport API origin only.
import { randomUUID } from 'node:crypto'
import { formatUcpAddress, parseUcpAddress } from '../../shared/ucp/ucp-address'
import type {
  CheckoutSession,
  MintUnlistedTokenInput,
  NegotiationEvent,
  NegotiationSession,
  OrderRecord,
  UnlistedTokenCreated,
  UnlistedTokenView
} from '../../shared/ucp/ucp-wire'
import type { SyncAuth } from '../people/people-sync-client'
import {
  createBuyerUcpTools,
  type BuyerNegotiationItem,
  type BuyerUcpToolResult
} from './buyer-ucp-tools'
import {
  ExternalInspectRefused,
  inspectExternalUcp,
  isExternalHttpsAddress,
  type ExternalUcpInspection
} from './external-ucp-inspect'
import { createNetworkArtifactService } from './network-artifact-service'
import { createNetworkGrantService } from './network-grant-service'
import { createNetworkNegotiationService } from './network-negotiation-service'
import type { MandateDevice } from './ucp-mandate-signer'
import type { UcpCloudClient } from './ucp-cloud-client'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

export type UcpCloudAccess = {
  cloud: UcpCloudClient
  /** The signal aborts when nobody waits for it any more. */
  resolveAuth: (signal?: AbortSignal) => Promise<SyncAuth>
  resolveOptionalAuth: () => Promise<UcpCloudCallAuth>
  /** The fetch anonymous reads of other sites and artifact uploads go through. */
  fetchImpl?: typeof globalThis.fetch
  /** The confirmed device that signs an owner's approval of negotiated terms. */
  resolveMandateDevice?: () => Promise<MandateDevice>
  /** Where connected grants install their pinned files. */
  grantsDir?: () => string
}

/** A buyer or share-link failure the CLI and window show as is. */
export class UcpOperationError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'UcpOperationError'
  }
}

export type NegotiationView = { negotiation: NegotiationSession; events: NegotiationEvent[] }

export type NegotiationDecisionInput = {
  resource: string
  negotiationId: string
  message?: string
  expectedVersion?: number
}

/** Signed-in auth when there is one, else the public base URL for anonymous reads. */
export async function resolveOptionalUcpAuth(
  resolveAuth: () => Promise<SyncAuth>,
  resolvePublicBaseUrl?: () => string
): Promise<SyncAuth | { baseUrl: string }> {
  try {
    return await resolveAuth()
  } catch {
    const baseUrl = resolvePublicBaseUrl?.()
    if (!baseUrl) {
      throw new Error(
        'Knotport cloud account is not signed in and no public base URL is configured.'
      )
    }
    return { baseUrl }
  }
}

/** The buyer's proposed lines as the negotiation routes take them. */
export function toProposedLineItems(
  items: readonly BuyerNegotiationItem[]
): Record<string, unknown>[] {
  return items.map((item) => ({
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

function unwrap<T>(result: BuyerUcpToolResult<T>): { ok: true } & T {
  if (result.ok === false) {
    throw new UcpOperationError(result.code, result.message)
  }
  return result
}

async function inspectExternal(
  access: UcpCloudAccess,
  address: string,
  includeDocuments?: boolean
): Promise<ExternalUcpInspection> {
  try {
    return await inspectExternalUcp({ fetchImpl: access.fetchImpl ?? globalThis.fetch }, address, {
      includeDocuments
    })
  } catch (error) {
    if (error instanceof ExternalInspectRefused) {
      throw new UcpOperationError(error.code, error.message)
    }
    throw error
  }
}

const IS_ADDRESS = /^(?:knotport:\/\/|https:\/\/)/i

/** A resource ID as given, or the ID a `knotport://` / HTTPS address resolves to. */
export async function resolveResourceId(
  access: UcpCloudAccess,
  resource: string,
  token?: string
): Promise<string> {
  const trimmed = resource.trim()
  if (!IS_ADDRESS.test(trimmed)) {
    return trimmed
  }
  const parsed = parseUcpAddress(trimmed)
  if (!parsed.ok) {
    throw new UcpOperationError(parsed.code, parsed.message)
  }
  const resolved = await access.cloud.resolveUri(
    await access.resolveOptionalAuth(),
    formatUcpAddress(parsed.address).knotportUri,
    token ?? parsed.address.token
  )
  return resolved.resource.resource_id
}

export function createUcpNetworkOperations(access: UcpCloudAccess) {
  const buyer = createBuyerUcpTools({
    cloud: access.cloud,
    resolveAuth: access.resolveAuth,
    resolveOptionalAuth: access.resolveOptionalAuth
  })

  return {
    /** Resolve, read the profile (anonymously off the Knotport origin), and intersect capabilities;
     *  a site outside Knotport is read from its well-known documents, with no credential. */
    inspect: async (args: {
      address: string
      token?: string
      requiredCapability?: string
      includeDocuments?: boolean
    }) =>
      isExternalHttpsAddress(args.address)
        ? inspectExternal(access, args.address, args.includeDocuments)
        : unwrap(await buyer.ucp_inspect_resource(args)),

    /** Machine artifacts: envelope preview, publish, and the immutable version history. */
    artifacts: createNetworkArtifactService(access),

    /** Typed zero-amount negotiation, governance policy and the owner's pending approvals. */
    terms: createNetworkNegotiationService(access),

    /** Grants: list, one-click connect, sandboxed invocation, pause, resume and revoke. */
    grants: createNetworkGrantService({
      ...access,
      grantsDir:
        access.grantsDir ??
        (() => {
          throw new UcpOperationError('grants_unavailable', 'This host cannot install grants.')
        })
    }),

    startNegotiation: async (args: {
      address: string
      intent: string
      items: BuyerNegotiationItem[]
      token?: string
    }) => unwrap(await buyer.ucp_start_negotiation(args)),

    getNegotiation: async (args: { resource: string; negotiationId: string }) => {
      const resourceId = await resolveResourceId(access, args.resource)
      return access.cloud.getNegotiation(await access.resolveAuth(), resourceId, args.negotiationId)
    },

    counterNegotiation: async (
      args: NegotiationDecisionInput & { items: BuyerNegotiationItem[] }
    ): Promise<NegotiationView> => {
      const resourceId = await resolveResourceId(access, args.resource)
      return access.cloud.submitNegotiationOffer(await access.resolveAuth(), {
        resourceId,
        negotiationId: args.negotiationId,
        clientOperationId: randomUUID(),
        proposedLineItems: toProposedLineItems(args.items),
        messageText: args.message,
        expectedVersion: args.expectedVersion
      })
    },

    acceptNegotiation: async (args: NegotiationDecisionInput): Promise<NegotiationView> => {
      const resourceId = await resolveResourceId(access, args.resource)
      return access.cloud.acceptNegotiation(await access.resolveAuth(), {
        resourceId,
        negotiationId: args.negotiationId,
        clientOperationId: randomUUID(),
        messageText: args.message,
        expectedVersion: args.expectedVersion
      })
    },

    withdrawNegotiation: async (args: NegotiationDecisionInput): Promise<NegotiationView> => {
      const resourceId = await resolveResourceId(access, args.resource)
      return access.cloud.withdrawNegotiation(await access.resolveAuth(), {
        resourceId,
        negotiationId: args.negotiationId,
        clientOperationId: randomUUID(),
        messageText: args.message,
        expectedVersion: args.expectedVersion
      })
    },

    createShareLink: async (
      resourceId: string,
      input: MintUnlistedTokenInput
    ): Promise<UnlistedTokenCreated> =>
      access.cloud.mintUnlistedToken(await access.resolveAuth(), resourceId, input),

    listShareLinks: async (resourceId: string): Promise<UnlistedTokenView[]> =>
      access.cloud.listUnlistedTokens(await access.resolveAuth(), resourceId),

    revokeShareLink: async (resourceId: string, tokenId: string): Promise<void> =>
      access.cloud.revokeUnlistedToken(await access.resolveAuth(), resourceId, tokenId),

    /** The seller's own read of a checkout, for the owner's approval card. */
    getCheckout: async (
      resourceId: string,
      checkoutId: string
    ): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> =>
      access.cloud.getCheckout(await access.resolveAuth(), resourceId, checkoutId)
  }
}

export type UcpNetworkOperations = ReturnType<typeof createUcpNetworkOperations>
