// Typed renderer RPC helpers for main-process `ucp.*` runtime methods.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { botHostTarget } from '@/lib/bot-hosts'
import type {
  ArtifactKind,
  ArtifactRiskTier,
  ArtifactTransport
} from '../../../../shared/network/artifact-envelope'
import type {
  CatalogSnapshot,
  CheckoutSession,
  DiscoveryItem,
  NetworkResource,
  OrderRecord,
  ResolvedResource,
  ResourceAnalytics,
  StoreProductPublic,
  UcpProfile,
  UcpPublishResourceInput,
  UcpUpdateResourceInput,
  VerifyCustomDomainResult
} from '../../../../shared/ucp/ucp-wire'

export type PublishResourceRpcInput = UcpPublishResourceInput & {
  localPathOrDsn?: string
  schemaAdapter?: string
}

export type PublishResourceRpcResult = {
  resource: NetworkResource
  binding: {
    resourceId: string
    localPathOrDsn: string
    schemaAdapter: string
    readOnlyCacheEnabled: boolean
  } | null
}

export type UcpDiscoverRpcParams = {
  q?: string
  kind?: string
  capability?: string
  tag?: string
  category?: string
  scope?: 'public' | 'contacts' | 'groups' | 'all'
  onlineOnly?: boolean
  limit?: number
  offset?: number
  artifactKind?: ArtifactKind
  transport?: ArtifactTransport
  maxRiskTier?: ArtifactRiskTier
}

export type UcpCheckoutDecisionResult = {
  checkout: CheckoutSession
  order: OrderRecord | null
}

export type UcpCheckoutView = UcpCheckoutDecisionResult & { resourceId: string }

export type UcpInspectResult = {
  canonicalUri: string
  httpsUrl: string
  resolved: ResolvedResource
  manifest: UcpProfile
  intersection: unknown
}

function localUcpTarget() {
  return botHostTarget(LOCAL_EXECUTION_HOST_ID)
}

export const ucpRpc = {
  publishResource: (input: PublishResourceRpcInput): Promise<PublishResourceRpcResult> =>
    callRuntimeRpc<PublishResourceRpcResult>(localUcpTarget(), 'ucp.resources.publish', input),

  listResources: (): Promise<NetworkResource[]> =>
    callRuntimeRpc<NetworkResource[]>(localUcpTarget(), 'ucp.resources.list', undefined),

  getResource: (resourceId: string): Promise<NetworkResource> =>
    callRuntimeRpc<NetworkResource>(localUcpTarget(), 'ucp.resources.get', { resourceId }),

  updateResource: (resourceId: string, patch: UcpUpdateResourceInput): Promise<NetworkResource> =>
    callRuntimeRpc<NetworkResource>(localUcpTarget(), 'ucp.resources.update', {
      resourceId,
      patch
    }),

  archiveResource: (resourceId: string): Promise<NetworkResource> =>
    callRuntimeRpc<NetworkResource>(localUcpTarget(), 'ucp.resources.archive', { resourceId }),

  discoverResources: (params: UcpDiscoverRpcParams = {}): Promise<DiscoveryItem[]> =>
    callRuntimeRpc<DiscoveryItem[]>(localUcpTarget(), 'ucp.resources.discover', params),

  resolveUri: (uri: string, token?: string): Promise<ResolvedResource> =>
    callRuntimeRpc<ResolvedResource>(
      localUcpTarget(),
      'ucp.resources.resolve',
      token ? { uri, token } : { uri }
    ),

  verifyDomain: (resourceId: string): Promise<VerifyCustomDomainResult> =>
    callRuntimeRpc<VerifyCustomDomainResult>(localUcpTarget(), 'ucp.resources.verifyDomain', {
      resourceId
    }),

  getResourceAnalytics: (resourceId: string, days: 7 | 14 | 30 = 7): Promise<ResourceAnalytics> =>
    callRuntimeRpc<ResourceAnalytics>(localUcpTarget(), 'ucp.resources.analytics', {
      resourceId,
      days
    }),

  approveCheckout: (params: {
    resourceId: string
    checkoutId: string
    note?: string
  }): Promise<UcpCheckoutDecisionResult> =>
    callRuntimeRpc<UcpCheckoutDecisionResult>(localUcpTarget(), 'ucp.checkouts.approve', params),

  declineCheckout: (params: {
    resourceId: string
    checkoutId: string
    reason?: string
  }): Promise<UcpCheckoutDecisionResult> =>
    callRuntimeRpc<UcpCheckoutDecisionResult>(localUcpTarget(), 'ucp.checkouts.decline', params),

  listStoreProducts: (params: {
    resourceId: string
    query?: string
    category?: string
    inStockOnly?: boolean
    limit?: number
    offset?: number
  }): Promise<StoreProductPublic[]> =>
    callRuntimeRpc<StoreProductPublic[]>(localUcpTarget(), 'ucp.store.listProducts', params),

  exportCatalogSnapshot: (resourceId: string): Promise<CatalogSnapshot> =>
    callRuntimeRpc<CatalogSnapshot>(localUcpTarget(), 'ucp.store.exportCatalogSnapshot', {
      resourceId
    }),

  /** The seller's read of a checkout and its order, for the owner's approval card. */
  getCheckout: (params: { checkoutId: string; resourceId?: string }): Promise<UcpCheckoutView> =>
    callRuntimeRpc<UcpCheckoutView>(localUcpTarget(), 'ucp.checkouts.get', params),

  getLocalNode: (): Promise<{ nodeId: string | null }> =>
    callRuntimeRpc<{ nodeId: string | null }>(localUcpTarget(), 'ucp.localNode.get', undefined),

  inspectResource: (params: {
    address: string
    token?: string
    requiredCapability?: string
  }): Promise<UcpInspectResult> =>
    callRuntimeRpc<UcpInspectResult>(localUcpTarget(), 'ucp.resources.inspect', params)
}
