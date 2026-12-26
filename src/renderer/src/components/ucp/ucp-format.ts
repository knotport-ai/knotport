// Shared display formatting helpers for UCP UI components.
import {
  formatUcpAddress,
  isValidAccountNumber,
  isValidGroupSlug,
  isValidPublicHandle,
  isValidResourceSlug,
  normalizePublicHandle,
  type FormattedUcpAddresses
} from '../../../../shared/ucp/ucp-address'
import {
  resolvePublishTaxonomy,
  type PublishCategory,
  type PublishSubtype,
  type PublishTaxonomyReadableResource,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import type {
  ResourceKind,
  ResourceOwnerKind,
  SettlementPolicy,
  VisibilityLevel
} from '../../../../shared/ucp/ucp-wire'
import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function formatMinorCurrency(amountMinor: number, currency: string): string {
  const normalizedCurrency = currency.trim().toUpperCase() || 'USD'
  try {
    return new Intl.NumberFormat(getIntlLocale(), {
      style: 'currency',
      currency: normalizedCurrency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amountMinor / 100)
  } catch {
    return `${normalizedCurrency} ${(amountMinor / 100).toFixed(2)}`
  }
}

export function formatReservationCountdown(
  expiresAt: string | null | undefined,
  nowMs: number,
  t: Translate
): string | null {
  if (!expiresAt) {
    return null
  }
  const expiresMs = Date.parse(expiresAt)
  if (!Number.isFinite(expiresMs)) {
    return null
  }
  const remainingSec = Math.floor((expiresMs - nowMs) / 1_000)
  if (remainingSec <= 0) {
    return t('ucp.activity.holdExpired', 'Hold expired')
  }
  const hours = Math.floor(remainingSec / 3_600)
  const minutes = Math.floor((remainingSec % 3_600) / 60)
  if (hours >= 1) {
    return t('ucp.activity.holdHoursLeft', 'Hold {{hours}}h {{minutes}}m left', {
      hours,
      minutes
    })
  }
  if (minutes >= 1) {
    return t('ucp.activity.holdMinutesLeft', 'Hold {{minutes}}m left', { minutes })
  }
  return t('ucp.activity.holdSecondsLeft', 'Hold {{seconds}}s left', { seconds: remainingSec })
}

export function getVisibilityLabel(visibility: VisibilityLevel, t: Translate): string {
  switch (visibility) {
    case 'private':
      return t('ucp.visibility.private', 'Private')
    case 'unlisted_link':
      return t('ucp.visibility.unlistedLink', 'Anyone with link')
    case 'contacts':
      return t('ucp.visibility.contacts', 'Contacts only')
    case 'group':
      return t('ucp.visibility.group', 'Group only')
    case 'public_discoverable':
      return t('ucp.visibility.publicDiscoverable', 'Public & discoverable')
  }
}

export function getSettlementPolicyLabel(policy: SettlementPolicy, t: Translate): string {
  switch (policy) {
    case 'owner_approval':
      return t('ucp.settlement.ownerApproval', 'Owner approval')
    case 'auto_accept':
      return t('ucp.settlement.autoAccept', 'Auto-accept')
    case 'auto_accept_below_threshold':
      return t('ucp.settlement.autoAcceptBelowThreshold', 'Auto-accept under limit')
  }
}

export function getPublishCategoryLabel(category: PublishCategory, t: Translate): string {
  switch (category) {
    case 'content':
      return t('ucp.taxonomy.category.content', 'Content')
    case 'service':
      return t('ucp.taxonomy.category.service', 'Service')
  }
}

export function getPublishSubtypeLabel(subtype: PublishSubtype, t: Translate): string {
  switch (subtype) {
    case 'page':
      return t('ucp.taxonomy.subtype.page', 'Page / Site')
    case 'docs':
      return t('ucp.taxonomy.subtype.docs', 'Docs & Knowledge')
    case 'files':
      return t('ucp.taxonomy.subtype.files', 'Files & Media')
    case 'store':
      return t('ucp.taxonomy.subtype.store', 'Store / Commerce')
    case 'booking':
      return t('ucp.taxonomy.subtype.booking', 'Booking & Appointment')
    case 'saas_api':
      return t('ucp.taxonomy.subtype.saasApi', 'SaaS & API')
    case 'skill_mcp':
      return t('ucp.taxonomy.subtype.skillMcp', 'Skill & MCP')
  }
}

export function getPublishSubtypeShortLabel(subtype: PublishSubtype, t: Translate): string {
  switch (subtype) {
    case 'page':
      return t('ucp.taxonomy.subtypeShort.page', 'Page')
    case 'docs':
      return t('ucp.taxonomy.subtypeShort.docs', 'Docs')
    case 'files':
      return t('ucp.taxonomy.subtypeShort.files', 'Files')
    case 'store':
      return t('ucp.taxonomy.subtypeShort.store', 'Store')
    case 'booking':
      return t('ucp.taxonomy.subtypeShort.booking', 'Booking')
    case 'saas_api':
      return t('ucp.taxonomy.subtypeShort.saasApi', 'SaaS & API')
    case 'skill_mcp':
      return t('ucp.taxonomy.subtypeShort.skillMcp', 'Skill & MCP')
  }
}

export function getDeliveryInterfaceLabel(iface: ServiceDeliveryInterface, t: Translate): string {
  switch (iface) {
    case 'skill':
      return t('ucp.taxonomy.interface.skill', 'Skill')
    case 'mcp':
      return t('ucp.taxonomy.interface.mcp', 'MCP')
    case 'ucp':
      return t('ucp.taxonomy.interface.ucp', 'Checkout & Orders')
    case 'web':
      return t('ucp.taxonomy.interface.web', 'Web')
  }
}

export function getResourceTaxonomyLabel(
  resource: PublishTaxonomyReadableResource,
  t: Translate
): string {
  const resolved = resolvePublishTaxonomy(resource)
  return getPublishSubtypeShortLabel(resolved.subtype, t)
}

export function getResourceKindLabel(kind: ResourceKind, t: Translate): string {
  return getResourceTaxonomyLabel({ resource_kind: kind }, t)
}

export function buildAddressPreview(params: {
  slug: string
  ownerKind: ResourceOwnerKind
  groupSlug: string
  ownerHandle: string
  t: Translate
}): { formatted: FormattedUcpAddresses | null; error: string | null } {
  const { slug, ownerKind, groupSlug, ownerHandle, t } = params
  const trimmedSlug = slug.trim()
  if (!trimmedSlug) {
    return {
      formatted: null,
      error: t(
        'ucp.publish.slugRequired',
        'Enter a resource slug (3–63 lowercase letters, digits, or hyphens).'
      )
    }
  }
  if (!isValidResourceSlug(trimmedSlug)) {
    return {
      formatted: null,
      error: t(
        'ucp.publish.slugInvalid',
        'Slug must be 3–63 lowercase letters, digits, or hyphens and cannot use a reserved name.'
      )
    }
  }
  if (ownerKind === 'group') {
    if (!isValidGroupSlug(groupSlug)) {
      return {
        formatted: null,
        error: t(
          'ucp.publish.groupSlugInvalid',
          'Group slug is not valid for a Knotport Network address.'
        )
      }
    }
    return {
      formatted: formatUcpAddress({
        kind: 'group_resource',
        groupSlug,
        resourceSlug: trimmedSlug
      }),
      error: null
    }
  }
  const normalizedHandle = normalizePublicHandle(ownerHandle)
  if (isValidAccountNumber(normalizedHandle)) {
    return {
      formatted: formatUcpAddress({
        kind: 'account_fallback_resource',
        accountNumber: normalizedHandle,
        resourceSlug: trimmedSlug
      }),
      error: null
    }
  }
  if (!isValidPublicHandle(normalizedHandle)) {
    return {
      formatted: null,
      error: t(
        'ucp.publish.handleInvalid',
        'Account handle is not valid for a Knotport Network address.'
      )
    }
  }
  return {
    formatted: formatUcpAddress({
      kind: 'account_resource',
      handle: normalizedHandle,
      resourceSlug: trimmedSlug
    }),
    error: null
  }
}

export function buildPlaceholderUcpUri(params: {
  ownerKind: ResourceOwnerKind
  groupSlug: string
  ownerHandle: string
}): string {
  if (params.ownerKind === 'group') {
    return `knotport://group/${params.groupSlug}/your-slug`
  }
  const normalized = normalizePublicHandle(params.ownerHandle)
  if (isValidAccountNumber(normalized)) {
    return `knotport://u/${normalized}/your-slug`
  }
  return `knotport://${normalized || params.ownerHandle}/your-slug`
}

/** The last part of a UCP capability name (`dev.ucp.shopping.checkout` → `checkout`), for chips. */
export function formatCapabilityLabel(capability: string): string {
  const parts = capability.split('.')
  const last = parts.findLast((part) => part.length > 0) ?? capability
  return last.replace(/[_-]+/g, ' ')
}
