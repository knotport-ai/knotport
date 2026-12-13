// Metadata/tag serialization, backward-compatible taxonomy resolution, and CLI input normalizers.
import {
  deriveUcpCapabilitiesForPublish,
  getCategoryForSubtype,
  isContentSubtype,
  isPublishCategory,
  isPublishSubtype,
  isServiceDeliveryInterface,
  isServiceSubtype,
  mapPublishTargetToWireKind,
  normalizeDeliveryInterfaces,
  type ContentSubtype,
  type PublishCategory,
  type PublishSubtype,
  type PublishTaxonomyInput,
  type PublishTaxonomyMetadata,
  type PublishTaxonomyReadableResource,
  type ResolvedPublishTaxonomy,
  type ServiceDeliveryInterface,
  type ServiceSubtype
} from './publish-taxonomy-types'

const TAXONOMY_CAT_TAG_PREFIX = 'kp:cat:'
const TAXONOMY_TYPE_TAG_PREFIX = 'kp:type:'
const TAXONOMY_IFACE_TAG_PREFIX = 'kp:iface:'

function coerceTaxonomyInput(input: PublishTaxonomyInput): {
  category: PublishCategory
  subtype: PublishSubtype
  deliveryInterfaces: ServiceDeliveryInterface[]
} {
  const category = input.category
  const subtype: PublishSubtype =
    category === 'content'
      ? isContentSubtype(input.subtype)
        ? input.subtype
        : 'docs'
      : isServiceSubtype(input.subtype)
        ? input.subtype
        : 'store'
  const deliveryInterfaces = normalizeDeliveryInterfaces(
    category,
    subtype,
    input.deliveryInterfaces
  )
  return { category, subtype, deliveryInterfaces }
}

/** Serializes Content/Service taxonomy and UCP capabilities into structured publish metadata. */
export function buildPublishTaxonomyMetadata(input: PublishTaxonomyInput): PublishTaxonomyMetadata {
  const { category, subtype, deliveryInterfaces } = coerceTaxonomyInput(input)
  const capabilities = deriveUcpCapabilitiesForPublish(category, subtype, deliveryInterfaces)
  if (category === 'content') {
    return {
      publishCategory: 'content',
      contentSubtype: subtype as ContentSubtype,
      deliveryInterfaces: [],
      capabilities
    }
  }
  return {
    publishCategory: 'service',
    serviceType: subtype as ServiceSubtype,
    deliveryInterfaces,
    capabilities
  }
}

export function isPublishTaxonomyTag(tag: string): boolean {
  const normalized = tag.trim().toLowerCase()
  return (
    normalized.startsWith(TAXONOMY_CAT_TAG_PREFIX) ||
    normalized.startsWith(TAXONOMY_TYPE_TAG_PREFIX) ||
    normalized.startsWith(TAXONOMY_IFACE_TAG_PREFIX)
  )
}

/** Strips internal `kp:*` taxonomy tags so user-facing tag lists show only user tags. */
export function stripPublishTaxonomyTags(tags: readonly string[] | null | undefined): string[] {
  return tags?.length ? tags.filter((tag) => !isPublishTaxonomyTag(tag)) : []
}

/** Encodes taxonomy onto wire-safe lowercase tags accepted by `knotport-server`. */
export function encodePublishTaxonomyTags(input: PublishTaxonomyInput): string[] {
  const { category, subtype, deliveryInterfaces } = coerceTaxonomyInput(input)
  return [
    `${TAXONOMY_CAT_TAG_PREFIX}${category}`,
    `${TAXONOMY_TYPE_TAG_PREFIX}${subtype}`,
    ...deliveryInterfaces.map((iface) => `${TAXONOMY_IFACE_TAG_PREFIX}${iface}`)
  ]
}

/** Merges user tags with wire-safe taxonomy tags while respecting the 20-tag wire limit. */
export function mergePublishTaxonomyTags(
  userTags: readonly string[] | null | undefined,
  input: PublishTaxonomyInput
): string[] {
  const taxonomyTags = encodePublishTaxonomyTags(input)
  const seen = new Set<string>(taxonomyTags)
  const cleanedUserTags: string[] = []
  for (const raw of userTags ?? []) {
    const normalized = raw.trim().toLowerCase()
    if (!normalized || isPublishTaxonomyTag(normalized) || seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    cleanedUserTags.push(normalized)
  }
  return [...cleanedUserTags.slice(0, Math.max(0, 20 - taxonomyTags.length)), ...taxonomyTags]
}

function resolveFromMetadata(metadata: Record<string, unknown>): ResolvedPublishTaxonomy | null {
  const rawCategory = metadata.publishCategory
  const rawContentSubtype = metadata.contentSubtype
  const rawServiceType = metadata.serviceType
  const rawSubtype = metadata.publishSubtype

  let category: PublishCategory | null = isPublishCategory(rawCategory) ? rawCategory : null
  let subtype: PublishSubtype | null = null

  if (category === 'content') {
    subtype = isContentSubtype(rawContentSubtype)
      ? rawContentSubtype
      : isContentSubtype(rawSubtype)
        ? rawSubtype
        : 'docs'
  } else if (category === 'service') {
    subtype = isServiceSubtype(rawServiceType)
      ? rawServiceType
      : isServiceSubtype(rawSubtype)
        ? rawSubtype
        : 'store'
  } else if (isContentSubtype(rawContentSubtype)) {
    category = 'content'
    subtype = rawContentSubtype
  } else if (isServiceSubtype(rawServiceType)) {
    category = 'service'
    subtype = rawServiceType
  } else if (isPublishSubtype(rawSubtype)) {
    category = getCategoryForSubtype(rawSubtype)
    subtype = rawSubtype
  }

  if (!category || !subtype) {
    return null
  }
  const rawInterfaces = Array.isArray(metadata.deliveryInterfaces)
    ? metadata.deliveryInterfaces.filter(isServiceDeliveryInterface)
    : undefined
  const deliveryInterfaces = normalizeDeliveryInterfaces(category, subtype, rawInterfaces)
  const rawCapabilities = Array.isArray(metadata.capabilities)
    ? metadata.capabilities.filter(
        (item): item is string => typeof item === 'string' && item.length > 0
      )
    : null
  const capabilities =
    rawCapabilities && (category === 'content' || rawCapabilities.length > 0)
      ? rawCapabilities
      : deriveUcpCapabilitiesForPublish(category, subtype, deliveryInterfaces)

  return {
    category,
    subtype,
    wireKind: mapPublishTargetToWireKind(category, subtype),
    deliveryInterfaces,
    capabilities,
    supportsSettlement: category === 'service'
  }
}

function resolveFromTags(
  tags: readonly string[],
  existingCapabilities?: readonly string[] | null
): ResolvedPublishTaxonomy | null {
  let category: PublishCategory | null = null
  let subtype: PublishSubtype | null = null
  const interfaces: ServiceDeliveryInterface[] = []

  for (const raw of tags) {
    const tag = raw.trim().toLowerCase()
    if (tag.startsWith(TAXONOMY_CAT_TAG_PREFIX)) {
      const value = tag.slice(TAXONOMY_CAT_TAG_PREFIX.length)
      if (isPublishCategory(value)) {
        category = value
      }
    } else if (tag.startsWith(TAXONOMY_TYPE_TAG_PREFIX)) {
      const value = tag.slice(TAXONOMY_TYPE_TAG_PREFIX.length)
      if (isPublishSubtype(value)) {
        subtype = value
      }
    } else if (tag.startsWith(TAXONOMY_IFACE_TAG_PREFIX)) {
      const value = tag.slice(TAXONOMY_IFACE_TAG_PREFIX.length)
      if (isServiceDeliveryInterface(value) && !interfaces.includes(value)) {
        interfaces.push(value)
      }
    }
  }

  if (!category && !subtype) {
    return null
  }
  const resolvedCategory = category ?? getCategoryForSubtype(subtype!)
  const resolvedSubtype: PublishSubtype =
    resolvedCategory === 'content'
      ? isContentSubtype(subtype)
        ? subtype
        : 'docs'
      : isServiceSubtype(subtype)
        ? subtype
        : 'store'
  const deliveryInterfaces = normalizeDeliveryInterfaces(
    resolvedCategory,
    resolvedSubtype,
    interfaces.length > 0 ? interfaces : undefined
  )
  const derivedCaps = deriveUcpCapabilitiesForPublish(
    resolvedCategory,
    resolvedSubtype,
    deliveryInterfaces
  )

  return {
    category: resolvedCategory,
    subtype: resolvedSubtype,
    wireKind: mapPublishTargetToWireKind(resolvedCategory, resolvedSubtype),
    deliveryInterfaces,
    capabilities: existingCapabilities?.length ? [...existingCapabilities] : derivedCaps,
    supportsSettlement: resolvedCategory === 'service'
  }
}

/** Resolves a published or discovered resource into the unified Content vs Service taxonomy with legacy fallback. */
export function resolvePublishTaxonomy(
  resource: PublishTaxonomyReadableResource
): ResolvedPublishTaxonomy {
  if (
    resource.metadata &&
    typeof resource.metadata === 'object' &&
    !Array.isArray(resource.metadata)
  ) {
    const fromMeta = resolveFromMetadata(resource.metadata)
    if (fromMeta) {
      return fromMeta
    }
  }
  if (resource.tags?.length) {
    const fromTags = resolveFromTags(resource.tags, resource.capabilities)
    if (fromTags) {
      return fromTags
    }
  }

  switch (resource.resource_kind) {
    case 'website':
      return {
        category: 'content',
        subtype: 'page',
        wireKind: 'website',
        deliveryInterfaces: [],
        capabilities: [],
        supportsSettlement: false
      }
    case 'document_collection':
      return {
        category: 'content',
        subtype: 'docs',
        wireKind: 'document_collection',
        deliveryInterfaces: [],
        capabilities: [],
        supportsSettlement: false
      }
    case 'service': {
      const deliveryInterfaces: ServiceDeliveryInterface[] = ['ucp', 'mcp', 'skill']
      return {
        category: 'service',
        subtype: 'store',
        wireKind: 'service',
        deliveryInterfaces,
        capabilities: deriveUcpCapabilitiesForPublish('service', 'store', deliveryInterfaces),
        supportsSettlement: true
      }
    }
    case 'bot_capability': {
      const deliveryInterfaces: ServiceDeliveryInterface[] = ['skill', 'mcp']
      return {
        category: 'service',
        subtype: 'skill_mcp',
        wireKind: 'bot_capability',
        deliveryInterfaces,
        capabilities: deriveUcpCapabilitiesForPublish('service', 'skill_mcp', deliveryInterfaces),
        supportsSettlement: true
      }
    }
    case 'database': {
      const deliveryInterfaces: ServiceDeliveryInterface[] = ['mcp', 'ucp']
      return {
        category: 'service',
        subtype: 'skill_mcp',
        wireKind: 'bot_capability',
        deliveryInterfaces,
        capabilities: deriveUcpCapabilitiesForPublish('service', 'skill_mcp', deliveryInterfaces),
        supportsSettlement: true
      }
    }
  }
}
