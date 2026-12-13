import { randomUUID } from 'node:crypto'
import {
  DEFAULT_CUSTOM_DOMAIN_DNS_TARGET,
  normalizeSettlementPolicy,
  sanitizeCustomDomainInput,
  type NetworkResource,
  type ResolvedResource,
  type UcpPublishResourceInput,
  type UcpUpdateResourceInput,
  type VerifyCustomDomainResult
} from '../../shared/ucp/ucp-wire'

export function buildLanResource(
  payload: UcpPublishResourceInput,
  localNodeId: string
): NetworkResource {
  const now = new Date().toISOString()
  const resourceId = `lan_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const canonicalUri =
    payload.owner_kind === 'group' && payload.group_slug
      ? `knotport://group/${payload.group_slug}/${payload.resource_slug}`
      : `knotport://${localNodeId}/${payload.resource_slug}`
  return {
    resource_id: resourceId,
    owner_kind: payload.owner_kind,
    owner_account_id: localNodeId,
    owner_conversation_id: payload.owner_conversation_id ?? null,
    resource_slug: payload.resource_slug,
    resource_kind: payload.resource_kind,
    title: payload.title,
    summary: payload.summary ?? '',
    category: payload.category ?? null,
    tags: payload.tags ?? [],
    assigned_bot_ids: payload.assigned_bot_ids ?? [],
    visibility_tier: 'private',
    transact_tier: 'private',
    settlement_policy: normalizeSettlementPolicy(payload.settlement_policy ?? 'owner_approval'),
    auto_accept_max_amount: payload.auto_accept_max_amount ?? null,
    currency: (payload.currency ?? 'USD').toUpperCase(),
    payment_mode: payload.payment_mode ?? 'test_mock',
    catalog_edge_cache_enabled: payload.catalog_edge_cache_enabled ?? false,
    status: 'active',
    version: 1,
    canonical_uri: canonicalUri,
    custom_domain: payload.custom_domain ? sanitizeCustomDomainInput(payload.custom_domain) : null,
    custom_domain_status: payload.custom_domain ? 'pending' : 'none',
    custom_domain_verification_token: payload.custom_domain
      ? `knotport-verify=${randomUUID().replace(/-/g, '').slice(0, 20)}`
      : null,
    custom_domain_verified_at: null,
    dns_target: DEFAULT_CUSTOM_DOMAIN_DNS_TARGET,
    view_count: 0,
    ...(payload.metadata ? { metadata: payload.metadata } : {}),
    ...(payload.capabilities ? { capabilities: payload.capabilities } : {}),
    published_at: now,
    created_at: now,
    updated_at: now
  }
}

export function applyLanResourcePatch(
  existing: NetworkResource,
  patch: UcpUpdateResourceInput
): NetworkResource {
  let nextCustomDomain = existing.custom_domain ?? null
  let nextCustomDomainStatus = existing.custom_domain_status ?? 'none'
  let nextCustomDomainToken = existing.custom_domain_verification_token ?? null
  let nextCustomDomainVerifiedAt = existing.custom_domain_verified_at ?? null
  if (patch.custom_domain !== undefined) {
    const cleaned = patch.custom_domain ? sanitizeCustomDomainInput(patch.custom_domain) : ''
    if (!cleaned) {
      nextCustomDomain = null
      nextCustomDomainStatus = 'none'
      nextCustomDomainToken = null
      nextCustomDomainVerifiedAt = null
    } else if (cleaned !== existing.custom_domain) {
      nextCustomDomain = cleaned
      nextCustomDomainStatus = 'pending'
      nextCustomDomainToken = `knotport-verify=${randomUUID().replace(/-/g, '').slice(0, 20)}`
      nextCustomDomainVerifiedAt = null
    }
  }
  return {
    ...existing,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.assigned_bot_ids !== undefined ? { assigned_bot_ids: patch.assigned_bot_ids } : {}),
    ...(patch.settlement_policy !== undefined
      ? { settlement_policy: normalizeSettlementPolicy(patch.settlement_policy) }
      : {}),
    ...(patch.auto_accept_max_amount !== undefined
      ? { auto_accept_max_amount: patch.auto_accept_max_amount }
      : {}),
    ...(patch.currency !== undefined ? { currency: patch.currency } : {}),
    ...(patch.catalog_edge_cache_enabled !== undefined
      ? { catalog_edge_cache_enabled: patch.catalog_edge_cache_enabled }
      : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.metadata !== undefined ? { metadata: patch.metadata } : {}),
    ...(patch.capabilities !== undefined ? { capabilities: patch.capabilities } : {}),
    custom_domain: nextCustomDomain,
    custom_domain_status: nextCustomDomainStatus,
    custom_domain_verification_token: nextCustomDomainToken,
    custom_domain_verified_at: nextCustomDomainVerifiedAt,
    dns_target: existing.dns_target ?? DEFAULT_CUSTOM_DOMAIN_DNS_TARGET,
    visibility_tier: 'private',
    version: existing.version + 1,
    updated_at: new Date().toISOString()
  }
}

export function resolveLanResourceMatch(resource: NetworkResource, uri: string): ResolvedResource {
  return {
    resource,
    canonical_uri: resource.canonical_uri ?? uri,
    https_url: `https://knotport.com/u/${resource.owner_account_id}/${resource.resource_slug}`,
    ucp_profile_url: `https://knotport.com/u/${resource.owner_account_id}/${resource.resource_slug}/.well-known/ucp`,
    host_online: true,
    catalog_edge_cache: null
  }
}

export function buildLanDomainPendingVerification(
  resource: NetworkResource
): VerifyCustomDomainResult {
  if (!resource.custom_domain) {
    throw new Error('No custom domain is configured for this resource.')
  }
  const dnsTarget = resource.dns_target ?? DEFAULT_CUSTOM_DOMAIN_DNS_TARGET
  return {
    resource_id: resource.resource_id,
    custom_domain: resource.custom_domain,
    custom_domain_status: 'pending',
    custom_domain_verified_at: null,
    verified: false,
    txt_verified: false,
    cname_verified: false,
    dns_target: dnsTarget,
    verification_token: resource.custom_domain_verification_token ?? 'knotport-verify=local',
    txt_record_host: `_knotport.${resource.custom_domain}`,
    message: 'Sign in to Knotport to publish and verify custom domains on the public network.'
  }
}

export function isOfflineNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('timed out') ||
    msg.includes('network')
  )
}
