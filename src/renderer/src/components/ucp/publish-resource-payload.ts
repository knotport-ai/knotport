// Payload builders and initial taxonomy resolver for PublishResourceDialog.
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  buildPublishTaxonomyMetadata,
  getCategoryForSubtype,
  getDefaultDeliveryInterfaces,
  inferPublishTargetFromPath,
  mapPublishTargetToWireKind,
  mergePublishTaxonomyTags,
  resolvePublishTaxonomy,
  type PublishCategory,
  type PublishSubtype,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import {
  sanitizeCustomDomainInput,
  type NetworkResource,
  type ResourceKind,
  type ResourceOwnerKind,
  type SettlementPolicy,
  type VisibilityLevel
} from '../../../../shared/ucp/ucp-wire'
import type { PublishResourceRpcInput } from './ucp-rpc'

export function generateClientOperationId(): string {
  return createNonSecureContextUuid()
}

export function buildPublishResourceInput(params: {
  ownerKind: ResourceOwnerKind
  ownerConversationId: string | null
  groupSlug: string
  slug: string
  publishCategory: PublishCategory
  publishSubtype: PublishSubtype
  deliveryInterfaces: readonly ServiceDeliveryInterface[]
  title: string
  summary: string
  assignedBotIds: readonly string[]
  visibility: VisibilityLevel
  lanOnly: boolean
  settlementPolicy: SettlementPolicy
  parsedThresholdMinor: number | null
  currency: string
  edgeCacheEnabled: boolean
  customDomain?: string
  localPathOrDsn: string
}): PublishResourceRpcInput {
  const normalizedCurrency = params.currency.trim().toUpperCase() || 'USD'
  const cleanedDomain = params.customDomain ? sanitizeCustomDomainInput(params.customDomain) : ''
  const isService = params.publishCategory === 'service'
  const wireKind = mapPublishTargetToWireKind(params.publishCategory, params.publishSubtype)
  const taxonomyMetadata = buildPublishTaxonomyMetadata({
    category: params.publishCategory,
    subtype: params.publishSubtype,
    deliveryInterfaces: params.deliveryInterfaces
  })
  const tags = mergePublishTaxonomyTags([], {
    category: params.publishCategory,
    subtype: params.publishSubtype,
    deliveryInterfaces: taxonomyMetadata.deliveryInterfaces
  })
  return {
    owner_kind: params.ownerKind,
    owner_conversation_id: params.ownerKind === 'group' ? params.ownerConversationId : null,
    ...(params.ownerKind === 'group' ? { group_slug: params.groupSlug } : {}),
    client_operation_id: generateClientOperationId(),
    resource_slug: params.slug.trim(),
    resource_kind: wireKind,
    title: params.title.trim(),
    summary: params.summary.trim(),
    tags,
    metadata: taxonomyMetadata,
    capabilities: taxonomyMetadata.capabilities,
    assigned_bot_ids: [...params.assignedBotIds],
    visibility_tier: params.lanOnly ? 'private' : params.visibility,
    settlement_policy: isService ? params.settlementPolicy : 'owner_approval',
    auto_accept_max_amount: isService ? params.parsedThresholdMinor : null,
    currency: normalizedCurrency,
    payment_mode: 'test_mock',
    catalog_edge_cache_enabled: isService ? params.edgeCacheEnabled : false,
    ...(cleanedDomain ? { custom_domain: cleanedDomain } : {}),
    ...(params.localPathOrDsn.trim() ? { localPathOrDsn: params.localPathOrDsn.trim() } : {})
  }
}

export function buildUpdateResourcePatch(params: {
  publishCategory: PublishCategory
  publishSubtype: PublishSubtype
  deliveryInterfaces: readonly ServiceDeliveryInterface[]
  existingTags?: readonly string[]
  title: string
  summary: string
  visibility: VisibilityLevel
  lanOnly: boolean
  settlementPolicy: SettlementPolicy
  parsedThresholdMinor: number | null
  currency: string
  edgeCacheEnabled: boolean
  customDomain?: string
  existingCustomDomain?: string | null
}): Partial<PublishResourceRpcInput> {
  const cleanedDomain = params.customDomain ? sanitizeCustomDomainInput(params.customDomain) : ''
  const hadDomain = Boolean(params.existingCustomDomain)
  const includeCustomDomain = cleanedDomain.length > 0 || hadDomain
  const isService = params.publishCategory === 'service'
  const taxonomyMetadata = buildPublishTaxonomyMetadata({
    category: params.publishCategory,
    subtype: params.publishSubtype,
    deliveryInterfaces: params.deliveryInterfaces
  })
  const tags = mergePublishTaxonomyTags(params.existingTags, {
    category: params.publishCategory,
    subtype: params.publishSubtype,
    deliveryInterfaces: taxonomyMetadata.deliveryInterfaces
  })
  return {
    title: params.title.trim(),
    summary: params.summary.trim(),
    tags,
    metadata: taxonomyMetadata,
    capabilities: taxonomyMetadata.capabilities,
    visibility_tier: params.lanOnly ? 'private' : params.visibility,
    ...(isService
      ? {
          settlement_policy: params.settlementPolicy,
          auto_accept_max_amount: params.parsedThresholdMinor,
          currency: params.currency.trim().toUpperCase() || 'USD',
          catalog_edge_cache_enabled: params.edgeCacheEnabled
        }
      : {}),
    ...(includeCustomDomain ? { custom_domain: cleanedDomain || null } : {})
  }
}

export function resolveInitialPublishTaxonomy(params: {
  existingResource: NetworkResource | null
  normalizedInitialPath: string
  initialCategory?: PublishCategory
  initialSubtype?: PublishSubtype
  initialResourceKind?: ResourceKind
}): {
  category: PublishCategory
  subtype: PublishSubtype
  deliveryInterfaces: ServiceDeliveryInterface[]
  explicit: boolean
} {
  if (params.existingResource) {
    const resolved = resolvePublishTaxonomy(params.existingResource)
    return {
      category: resolved.category,
      subtype: resolved.subtype,
      deliveryInterfaces: resolved.deliveryInterfaces,
      explicit: true
    }
  }
  if (params.initialSubtype) {
    const category = getCategoryForSubtype(params.initialSubtype)
    return {
      category,
      subtype: params.initialSubtype,
      deliveryInterfaces: getDefaultDeliveryInterfaces(category, params.initialSubtype),
      explicit: true
    }
  }
  if (params.initialCategory) {
    const subtype: PublishSubtype = params.initialCategory === 'service' ? 'store' : 'page'
    return {
      category: params.initialCategory,
      subtype,
      deliveryInterfaces: getDefaultDeliveryInterfaces(params.initialCategory, subtype),
      explicit: true
    }
  }
  if (params.initialResourceKind) {
    const resolved = resolvePublishTaxonomy({ resource_kind: params.initialResourceKind })
    return {
      category: resolved.category,
      subtype: resolved.subtype,
      deliveryInterfaces: resolved.deliveryInterfaces,
      explicit: true
    }
  }
  if (params.normalizedInitialPath) {
    const inferred = inferPublishTargetFromPath(params.normalizedInitialPath)
    return {
      category: inferred.category,
      subtype: inferred.subtype,
      deliveryInterfaces: inferred.deliveryInterfaces,
      explicit: false
    }
  }
  return {
    category: 'content',
    subtype: 'page',
    deliveryInterfaces: [],
    explicit: false
  }
}
