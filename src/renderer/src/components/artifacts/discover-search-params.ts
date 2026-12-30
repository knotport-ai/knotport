import { riskTierWithin } from '../../../../shared/network/artifact-risk'
import { resolvePublishTaxonomy } from '../../../../shared/ucp/publish-taxonomy'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import type { UcpDiscoverRpcParams } from '../ucp/ucp-rpc'
import type { DiscoverFilterState } from './ArtifactsDiscoverFilters'

export const DISCOVER_PAGE_SIZE = 30

/** The search params for one page; a subtype is a taxonomy tag, which the server matches exactly. */
export function buildDiscoverParams(
  query: string,
  filters: DiscoverFilterState,
  offset: number
): UcpDiscoverRpcParams {
  return {
    limit: DISCOVER_PAGE_SIZE,
    offset,
    ...(query ? { q: query } : {}),
    ...(filters.category !== 'all' ? { category: filters.category } : {}),
    ...(filters.subtype ? { tag: `kp:type:${filters.subtype}` } : {}),
    ...(filters.capability ? { capability: filters.capability } : {}),
    ...(filters.scope !== 'public' ? { scope: filters.scope } : {}),
    ...(filters.onlineOnly ? { onlineOnly: true } : {}),
    ...(filters.artifactKind ? { artifactKind: filters.artifactKind } : {}),
    ...(filters.transport ? { transport: filters.transport } : {}),
    ...(filters.maxRisk ? { maxRiskTier: filters.maxRisk } : {})
  }
}

/** The same filters applied to what came back, so a host that ignores one never shows rows outside it. */
export function matchesDiscoverFilters(item: DiscoveryItem, filters: DiscoverFilterState): boolean {
  const taxonomy = resolvePublishTaxonomy(item)
  return (
    (filters.category === 'all' || taxonomy.category === filters.category) &&
    (!filters.subtype || taxonomy.subtype === filters.subtype) &&
    (!filters.capability || (item.capabilities ?? []).includes(filters.capability)) &&
    (!filters.artifactKind || (item.artifact_kinds ?? []).includes(filters.artifactKind)) &&
    (!filters.transport || (item.interface_transports ?? []).includes(filters.transport)) &&
    (!filters.maxRisk || riskTierWithin(item.risk_tier, filters.maxRisk))
  )
}
