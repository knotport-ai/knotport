// Shared helpers for deriving UCP resource titles, slugs, inferred kinds, and normalizing aliases.
import {
  formatUcpAddress,
  isValidAccountNumber,
  isValidGroupSlug,
  isValidPublicHandle,
  isValidResourceSlug,
  normalizePublicHandle,
  type FormattedUcpAddresses
} from './ucp-address'
import {
  inferPublishTargetFromPath,
  mapPublishTargetToWireKind,
  normalizePublishTypeInput,
  type CanonicalPublishWireKind
} from './publish-taxonomy'
import {
  normalizeSettlementPolicy,
  type NetworkResource,
  type ResourceOwnerKind,
  type SettlementPolicy,
  type VisibilityLevel
} from './ucp-wire'

function extractBasename(filePath: string): string {
  const normalized = filePath.trim().replace(/[\\/]+$/, '')
  if (!normalized) {
    return ''
  }
  const parts = normalized.split(/[\\/]/)
  return parts.at(-1) ?? ''
}

function splitNameAndExtension(fileName: string): { stem: string; ext: string } {
  const dotIndex = fileName.lastIndexOf('.')
  if (dotIndex <= 0) {
    return { stem: fileName, ext: '' }
  }
  return {
    stem: fileName.slice(0, dotIndex),
    ext: fileName.slice(dotIndex).toLowerCase()
  }
}

/** Infers the canonical wire ResourceKind from a local file or folder path (never emits `database`). */
export function inferResourceKindFromPath(filePath: string): CanonicalPublishWireKind {
  return inferPublishTargetFromPath(filePath).wireKind
}

/** Converts a file or folder path into a human-readable display title (e.g. `ceramic-store.sqlite` -> `Ceramic Store`). */
export function deriveTitleFromFilePath(filePath: string): string {
  const base = extractBasename(filePath)
  if (!base) {
    return ''
  }
  const { stem } = splitNameAndExtension(base)
  const words = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  if (words.length === 0) {
    return base
  }
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

/** Derives a lowercase hyphenated slug from arbitrary text. */
export function deriveSlugFromText(text: string, options?: { ensureValid?: boolean }): string {
  let slug = text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '')

  if (!options?.ensureValid) {
    return slug
  }
  if (!slug) {
    return 'resource'
  }
  if (!isValidResourceSlug(slug)) {
    slug = `${slug}-resource`.slice(0, 63).replace(/-+$/g, '')
  }
  if (!isValidResourceSlug(slug)) {
    return 'resource'
  }
  return slug
}

/** Derives a valid lowercase UCP slug from a local file or folder path. */
export function deriveSlugFromFilePath(filePath: string): string {
  const base = extractBasename(filePath)
  const { stem } = splitNameAndExtension(base)
  return deriveSlugFromText(stem || base, { ensureValid: true })
}

/** Normalizes user/CLI/agent resource kind aliases into canonical wire ResourceKind values (never `database`). */
export function normalizeResourceKindInput(raw: string): CanonicalPublishWireKind | null {
  const normalized = normalizePublishTypeInput(raw)
  if (!normalized) {
    return null
  }
  return mapPublishTargetToWireKind(normalized.category, normalized.subtype)
}

/** Normalizes user/CLI/agent visibility aliases into canonical wire VisibilityLevel values. */
export function normalizeVisibilityInput(raw: string): VisibilityLevel | null {
  switch (raw.trim().toLowerCase()) {
    case 'private':
    case 'lan':
      return 'private'
    case 'unlisted_link':
    case 'unlisted':
    case 'link':
      return 'unlisted_link'
    case 'contacts':
    case 'contacts_only':
    case 'friends':
      return 'contacts'
    case 'group':
    case 'group_only':
      return 'group'
    case 'public_discoverable':
    case 'public':
      return 'public_discoverable'
    default:
      return null
  }
}

/** Normalizes user/CLI/agent settlement policy aliases into canonical wire SettlementPolicy values. */
export function normalizeSettlementInput(raw: string): SettlementPolicy | null {
  switch (raw.trim().toLowerCase()) {
    case 'owner_approval':
      return normalizeSettlementPolicy('owner_approval')
    case 'auto_accept':
      return normalizeSettlementPolicy('auto_accept')
    case 'auto_accept_below_threshold':
    case 'auto_accept_under_threshold':
      return normalizeSettlementPolicy('auto_accept_below_threshold')
    default:
      return null
  }
}

/** Resolves canonical URLs for a published NetworkResource, falling back to local formatting when omitted by the server. */
export function resolvePublishedResourceAddresses(
  resource: Pick<
    NetworkResource,
    'owner_kind' | 'resource_slug' | 'canonical_uri' | 'https_url' | 'ucp_profile_url'
  >,
  fallback?: {
    ownerKind?: ResourceOwnerKind
    ownerHandle?: string
    groupSlug?: string
  }
): {
  canonicalUri: string | null
  httpsUrl: string | null
  ucpProfileUrl: string | null
} {
  let formatted: FormattedUcpAddresses | null = null
  const ownerKind = resource.owner_kind ?? fallback?.ownerKind ?? 'account'
  if (isValidResourceSlug(resource.resource_slug)) {
    if (ownerKind === 'group' && fallback?.groupSlug && isValidGroupSlug(fallback.groupSlug)) {
      formatted = formatUcpAddress({
        kind: 'group_resource',
        groupSlug: fallback.groupSlug,
        resourceSlug: resource.resource_slug
      })
    } else if (ownerKind === 'account' && fallback?.ownerHandle) {
      const normalizedHandle = normalizePublicHandle(fallback.ownerHandle)
      if (isValidAccountNumber(normalizedHandle)) {
        formatted = formatUcpAddress({
          kind: 'account_fallback_resource',
          accountNumber: normalizedHandle,
          resourceSlug: resource.resource_slug
        })
      } else if (isValidPublicHandle(normalizedHandle)) {
        formatted = formatUcpAddress({
          kind: 'account_resource',
          handle: normalizedHandle,
          resourceSlug: resource.resource_slug
        })
      }
    }
  }
  return {
    canonicalUri: resource.canonical_uri ?? formatted?.knotportUri ?? null,
    httpsUrl: resource.https_url ?? formatted?.httpsUrl ?? null,
    ucpProfileUrl: resource.ucp_profile_url ?? formatted?.ucpProfileUrl ?? null
  }
}
