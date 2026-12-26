// Main-process UCP service coordinating `UcpCloudClient`, `LocalResourceBindingsStore`,
// local `StoreDbAdapter` instances, and owner checkout approval actions.
import { randomUUID } from 'node:crypto'
import type {
  CatalogSnapshot,
  CheckoutSession,
  DiscoveryItem,
  NetworkResource,
  OrderRecord,
  ResolvedResource,
  ResourceAnalytics,
  StoreProductPublic,
  UcpPublishResourceInput,
  UcpUpdateResourceInput,
  VerifyCustomDomainResult
} from '../../shared/ucp/ucp-wire'
import {
  applyLanResourcePatch,
  buildLanDomainPendingVerification,
  buildLanResource,
  isOfflineNetworkError,
  resolveLanResourceMatch
} from './ucp-lan-resources'
import type { SyncAuth } from '../people/people-sync-client'
import type { LocalResourceBinding, LocalResourceBindingsStore } from './local-resource-bindings'
import { StoreDbAdapter, type ListProductsQuery } from './store-db-adapter'
import type { UcpCloudClient, UcpDiscoverQuery } from './ucp-cloud-client'
import {
  createBuyerUcpTools,
  type BuyerUcpRequestSigner,
  type BuyerUcpToolkit
} from './buyer-ucp-tools'
import {
  createUcpNetworkOperations,
  resolveOptionalUcpAuth,
  type UcpCloudAccess,
  type UcpNetworkOperations
} from './ucp-network-operations'

export class UcpNotSignedInError extends Error {
  constructor(message = 'Sign in to Knotport to access Knotport Network cloud services.') {
    super(message)
    this.name = 'UcpNotSignedInError'
  }
}

export type UcpServiceDeps = {
  cloud: UcpCloudClient
  bindings: LocalResourceBindingsStore
  resolveAuth: () => Promise<SyncAuth>
  resolvePublicBaseUrl?: () => string
  resolveLocalNodeId?: () => string
  fetchImpl?: typeof globalThis.fetch
} & Pick<UcpCloudAccess, 'resolveMandateDevice' | 'grantsDir'>

export type PublishResourceWithBindingInput = UcpPublishResourceInput & {
  /** Local-only SQLite path or artifact path; saved to `local_resource_bindings`, never sent to cloud. */
  localPathOrDsn?: string
  schemaAdapter?: string
}

export class UcpService {
  private readonly storeAdapters = new Map<string, StoreDbAdapter>()
  private networkOperations: UcpNetworkOperations | null = null

  constructor(private readonly deps: UcpServiceDeps) {}

  dispose(): void {
    for (const adapter of this.storeAdapters.values()) {
      adapter.close()
    }
    this.storeAdapters.clear()
  }

  async publishResource(input: PublishResourceWithBindingInput): Promise<{
    resource: NetworkResource
    binding: LocalResourceBinding | null
  }> {
    const { localPathOrDsn, schemaAdapter, ...cloudPayload } = input
    let resource: NetworkResource
    try {
      const auth = await this.deps.resolveAuth()
      resource = await this.deps.cloud.publishResource(auth, cloudPayload)
    } catch (error) {
      if (!(error instanceof UcpNotSignedInError) || !this.deps.resolveLocalNodeId) {
        throw error
      }
      if (cloudPayload.visibility_tier !== 'private') {
        throw new UcpNotSignedInError('Sign in to Knotport to publish outside your local network.')
      }
      resource = buildLanResource(cloudPayload, this.deps.resolveLocalNodeId())
      this.deps.bindings.upsertLanResource(resource)
    }

    let binding: LocalResourceBinding | null = null
    if (localPathOrDsn) {
      binding = this.deps.bindings.upsert({
        resourceId: resource.resource_id,
        ownerScope: resource.owner_kind,
        localKind: resource.resource_kind,
        localPathOrDsn,
        schemaAdapter: schemaAdapter ?? 'canonical_store_sqlite',
        assignedBotId: resource.assigned_bot_ids[0] ?? null,
        readOnlyCacheEnabled: resource.catalog_edge_cache_enabled
      })
    }
    return { resource, binding }
  }

  async listResources(): Promise<NetworkResource[]> {
    const lanResources = this.deps.resolveLocalNodeId
      ? this.deps.bindings.listLanResources().map((item) => ({
          ...item,
          view_count: this.deps.bindings.countLocalViews(item.resource_id)
        }))
      : []
    try {
      const auth = await this.deps.resolveAuth()
      const cloudResources = await this.deps.cloud.listResources(auth)
      return lanResources.length > 0 ? [...cloudResources, ...lanResources] : cloudResources
    } catch (error) {
      if (error instanceof UcpNotSignedInError && this.deps.resolveLocalNodeId) {
        return lanResources
      }
      throw error
    }
  }

  async getResource(resourceId: string): Promise<NetworkResource> {
    if (resourceId.startsWith('lan_')) {
      const local = this.deps.bindings.getLanResource(resourceId)
      if (!local) {
        throw new Error(`Resource "${resourceId}" not found.`)
      }
      this.deps.bindings.recordLocalAccessEvent({
        resourceId,
        eventKind: 'view',
        actorKind: 'human'
      })
      return {
        ...local,
        view_count: this.deps.bindings.countLocalViews(resourceId)
      }
    }
    const auth = await this.deps.resolveAuth()
    return this.deps.cloud.getResource(auth, resourceId)
  }

  async updateResource(
    resourceId: string,
    patch: UcpUpdateResourceInput
  ): Promise<NetworkResource> {
    let updated: NetworkResource
    if (resourceId.startsWith('lan_')) {
      const existing = this.deps.bindings.getLanResource(resourceId)
      if (!existing) {
        throw new Error(`Resource "${resourceId}" not found.`)
      }
      updated = this.deps.bindings.upsertLanResource(applyLanResourcePatch(existing, patch))
    } else {
      const auth = await this.deps.resolveAuth()
      updated = await this.deps.cloud.updateResource(auth, resourceId, patch)
    }
    const existingBinding = this.deps.bindings.get(resourceId)
    if (existingBinding) {
      this.deps.bindings.upsert({
        ...existingBinding,
        assignedBotId: updated.assigned_bot_ids[0] ?? existingBinding.assignedBotId,
        readOnlyCacheEnabled: updated.catalog_edge_cache_enabled
      })
    }
    return updated
  }

  async archiveResource(resourceId: string): Promise<NetworkResource> {
    let archived: NetworkResource
    if (resourceId.startsWith('lan_')) {
      const existing = this.deps.bindings.getLanResource(resourceId)
      if (!existing) {
        throw new Error(`Resource "${resourceId}" not found.`)
      }
      this.deps.bindings.removeLanResource(resourceId)
      archived = { ...existing, status: 'archived', updated_at: new Date().toISOString() }
    } else {
      const auth = await this.deps.resolveAuth()
      archived = await this.deps.cloud.archiveResource(auth, resourceId)
    }
    this.storeAdapters.get(resourceId)?.close()
    this.storeAdapters.delete(resourceId)
    this.deps.bindings.remove(resourceId)
    return archived
  }

  async discoverResources(query: UcpDiscoverQuery = {}): Promise<DiscoveryItem[]> {
    const auth = await this.resolveOptionalAuth()
    return this.deps.cloud.discover(auth, query)
  }

  async resolveUri(uri: string, token?: string): Promise<ResolvedResource> {
    if (this.deps.resolveLocalNodeId) {
      const normalizedUri = uri.trim().toLowerCase()
      const localMatch = this.deps.bindings
        .listLanResources()
        .find(
          (item) =>
            item.canonical_uri === uri || item.custom_domain?.toLowerCase() === normalizedUri
        )
      if (localMatch) {
        const isDomainHit = localMatch.custom_domain?.toLowerCase() === normalizedUri
        this.deps.bindings.recordLocalAccessEvent({
          resourceId: localMatch.resource_id,
          eventKind: isDomainHit ? 'domain_hit' : 'view',
          actorKind: 'human'
        })
        const viewCount = this.deps.bindings.countLocalViews(localMatch.resource_id)
        return resolveLanResourceMatch({ ...localMatch, view_count: viewCount }, uri)
      }
    }
    const auth = await this.resolveOptionalAuth()
    return this.deps.cloud.resolveUri(auth, uri, token)
  }

  async verifyCustomDomain(resourceId: string): Promise<VerifyCustomDomainResult> {
    if (resourceId.startsWith('lan_')) {
      const local = this.deps.bindings.getLanResource(resourceId)
      if (!local) {
        throw new Error(`Resource "${resourceId}" not found.`)
      }
      return buildLanDomainPendingVerification(local)
    }
    const auth = await this.deps.resolveAuth()
    return this.deps.cloud.verifyCustomDomain(auth, resourceId)
  }

  async getResourceAnalytics(
    resourceId: string,
    days: 7 | 14 | 30 = 7
  ): Promise<ResourceAnalytics> {
    if (resourceId.startsWith('lan_')) {
      return this.deps.bindings.getLocalResourceAnalytics(resourceId, days)
    }
    try {
      const auth = await this.deps.resolveAuth()
      return await this.deps.cloud.getResourceAnalytics(auth, resourceId, days)
    } catch (error) {
      if (error instanceof UcpNotSignedInError || isOfflineNetworkError(error)) {
        return this.deps.bindings.getLocalResourceAnalytics(resourceId, days)
      }
      throw error
    }
  }

  async approveCheckout(args: {
    resourceId: string
    checkoutId: string
    note?: string
  }): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> {
    const auth = await this.deps.resolveAuth()
    return this.deps.cloud.approveCheckout(auth, {
      resourceId: args.resourceId,
      checkoutId: args.checkoutId,
      idempotencyKey: `approve:${args.checkoutId}:${randomUUID()}`,
      note: args.note
    })
  }

  async declineCheckout(args: {
    resourceId: string
    checkoutId: string
    reason?: string
  }): Promise<{ checkout: CheckoutSession; order: OrderRecord | null }> {
    const auth = await this.deps.resolveAuth()
    return this.deps.cloud.declineCheckout(auth, args)
  }

  listStoreProducts(resourceId: string, query?: ListProductsQuery): StoreProductPublic[] {
    return this.openStoreAdapter(resourceId).listProducts(query)
  }

  exportCatalogSnapshot(resourceId: string): CatalogSnapshot {
    return this.openStoreAdapter(resourceId).exportCatalogSnapshot(resourceId)
  }

  /** Creates buyer-side UCP tools bound to this service's cloud client and auth resolver. */
  createBuyerTools(options?: {
    buyerProfileUri?: string
    signRequest?: BuyerUcpRequestSigner
  }): BuyerUcpToolkit {
    return createBuyerUcpTools({
      cloud: this.deps.cloud,
      resolveAuth: this.deps.resolveAuth,
      resolveOptionalAuth: () => this.resolveOptionalAuth(),
      buyerProfileUri: options?.buyerProfileUri,
      signRequest: options?.signRequest
    })
  }

  /** Buyer inspect and negotiation, share links and the seller's checkout read. */
  network(): UcpNetworkOperations {
    this.networkOperations ??= createUcpNetworkOperations({
      ...this.deps,
      resolveOptionalAuth: () => this.resolveOptionalAuth()
    })
    return this.networkOperations
  }

  /** The node ID signed-out publishing uses, so the window previews the address it will get. */
  localNodeId(): string | null {
    return this.deps.resolveLocalNodeId?.() ?? null
  }

  private openStoreAdapter(resourceId: string): StoreDbAdapter {
    const cached = this.storeAdapters.get(resourceId)
    if (cached) {
      return cached
    }
    const binding = this.deps.bindings.get(resourceId)
    if (!binding) {
      throw new Error(`No local resource binding found for resource "${resourceId}".`)
    }
    const adapter = new StoreDbAdapter(binding.localPathOrDsn)
    this.storeAdapters.set(resourceId, adapter)
    return adapter
  }

  private resolveOptionalAuth(): Promise<SyncAuth | { baseUrl: string }> {
    return resolveOptionalUcpAuth(this.deps.resolveAuth, this.deps.resolvePublicBaseUrl)
  }
}
