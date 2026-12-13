// Native file/folder browsing and unified Content vs Service form state for PublishResourceDialog.
import { useMemo, useState } from 'react'
import {
  getCategoryForSubtype,
  getDefaultDeliveryInterfaces,
  inferPublishTargetFromPath,
  isContentSubtype,
  isPrivateBackingDataPath,
  isServiceSubtype,
  normalizeDeliveryInterfaces,
  type ContentSubtype,
  type PublishCategory,
  type PublishSubtype,
  type ServiceDeliveryInterface,
  type ServiceSubtype
} from '../../../../shared/ucp/publish-taxonomy'
import {
  deriveSlugFromFilePath,
  deriveSlugFromText,
  deriveTitleFromFilePath
} from '../../../../shared/ucp/ucp-resource-defaults'
import {
  validateCustomDomainHostname,
  type NetworkResource,
  type ResourceKind,
  type ResourceOwnerKind,
  type SettlementPolicy,
  type VisibilityLevel
} from '../../../../shared/ucp/ucp-wire'
import { resolveInitialPublishTaxonomy } from './publish-resource-payload'

export { buildPublishResourceInput, buildUpdateResourcePatch } from './publish-resource-payload'
export { usePublishLocalPathPicker } from './use-publish-file-picker'

export function usePublishResourceFormState(params: {
  ownerKind: ResourceOwnerKind
  existingResource: NetworkResource | null
  normalizedInitialPath: string
  initialTitle?: string
  initialSlug?: string
  initialCategory?: PublishCategory
  initialSubtype?: PublishSubtype
  initialResourceKind?: ResourceKind
}) {
  const {
    ownerKind,
    existingResource,
    normalizedInitialPath,
    initialTitle,
    initialSlug,
    initialCategory,
    initialSubtype,
    initialResourceKind
  } = params
  const isEditing = existingResource !== null

  const initialTaxonomy = useMemo(
    () =>
      resolveInitialPublishTaxonomy({
        existingResource,
        normalizedInitialPath,
        initialCategory,
        initialSubtype,
        initialResourceKind
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Dialog mounts fresh per publish session.
    []
  )

  const [publishCategory, setPublishCategory] = useState<PublishCategory>(initialTaxonomy.category)
  const [publishSubtype, setPublishSubtype] = useState<PublishSubtype>(initialTaxonomy.subtype)
  const [lastContentSubtype, setLastContentSubtype] = useState<ContentSubtype>(
    isContentSubtype(initialTaxonomy.subtype) ? initialTaxonomy.subtype : 'page'
  )
  const [lastServiceSubtype, setLastServiceSubtype] = useState<ServiceSubtype>(
    isServiceSubtype(initialTaxonomy.subtype) ? initialTaxonomy.subtype : 'store'
  )
  const [deliveryInterfaces, setDeliveryInterfaces] = useState<ServiceDeliveryInterface[]>(
    initialTaxonomy.deliveryInterfaces
  )
  const [taxonomyManuallyEdited, setTaxonomyManuallyEdited] = useState(
    () => isEditing || initialTaxonomy.explicit
  )
  const [interfacesManuallyEdited, setInterfacesManuallyEdited] = useState(() => isEditing)

  const [title, setTitle] = useState(() =>
    existingResource
      ? existingResource.title
      : (initialTitle ??
        (normalizedInitialPath ? deriveTitleFromFilePath(normalizedInitialPath) : ''))
  )
  const [slug, setSlug] = useState(() => {
    if (existingResource) {
      return existingResource.resource_slug
    }
    if (initialSlug !== undefined) {
      return initialSlug
    }
    if (initialTitle) {
      return deriveSlugFromText(initialTitle, { ensureValid: true })
    }
    return normalizedInitialPath ? deriveSlugFromFilePath(normalizedInitialPath) : ''
  })
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(
    () => isEditing || initialTitle !== undefined
  )
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(
    () => isEditing || initialSlug !== undefined
  )
  const [slugTouched, setSlugTouched] = useState(false)
  const [summary, setSummary] = useState(existingResource?.summary ?? '')
  const [localPathOrDsn, setLocalPathOrDsn] = useState(normalizedInitialPath)
  const [visibility, setVisibility] = useState<VisibilityLevel>(
    existingResource?.visibility_tier ?? (ownerKind === 'group' ? 'group' : 'private')
  )
  const [settlementPolicy, setSettlementPolicy] = useState<SettlementPolicy>(
    existingResource?.settlement_policy ?? 'owner_approval'
  )
  const [currency, setCurrency] = useState(existingResource?.currency ?? 'USD')
  const [thresholdMajor, setThresholdMajor] = useState(
    existingResource?.auto_accept_max_amount != null
      ? (existingResource.auto_accept_max_amount / 100).toFixed(2)
      : '50.00'
  )
  const [edgeCacheEnabled, setEdgeCacheEnabled] = useState(
    existingResource?.catalog_edge_cache_enabled ?? false
  )
  const [customDomain, setCustomDomain] = useState(existingResource?.custom_domain ?? '')
  const customDomainValid = useMemo(
    () => !customDomain.trim() || validateCustomDomainHostname(customDomain).ok,
    [customDomain]
  )

  const parsedThresholdMinor = useMemo(() => {
    if (publishCategory !== 'service' || settlementPolicy !== 'auto_accept_below_threshold') {
      return null
    }
    const parsed = Number.parseFloat(thresholdMajor)
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null
  }, [publishCategory, settlementPolicy, thresholdMajor])

  const hasPrivateBackingData = useMemo(() => {
    const trimmed = localPathOrDsn.trim()
    return Boolean(trimmed) && (publishCategory === 'service' || isPrivateBackingDataPath(trimmed))
  }, [localPathOrDsn, publishCategory])

  const handleTitleChange = (nextTitle: string): void => {
    setTitle(nextTitle)
    setTitleManuallyEdited(nextTitle.trim().length > 0)
    if (!isEditing && !slugManuallyEdited) {
      setSlug(deriveSlugFromText(nextTitle))
    }
  }

  const handleSlugChange = (nextRaw: string): void => {
    const normalized = nextRaw.toLowerCase()
    setSlug(normalized)
    setSlugTouched(true)
    setSlugManuallyEdited(normalized.trim().length > 0)
  }

  const handlePublishCategoryChange = (nextCategory: PublishCategory): void => {
    if (isEditing || nextCategory === publishCategory) {
      return
    }
    setPublishCategory(nextCategory)
    setTaxonomyManuallyEdited(true)
    if (nextCategory === 'content') {
      setPublishSubtype(lastContentSubtype)
    } else {
      setPublishSubtype(lastServiceSubtype)
      setDeliveryInterfaces((prev) =>
        normalizeDeliveryInterfaces('service', lastServiceSubtype, prev)
      )
    }
  }

  const handlePublishSubtypeChange = (nextSubtype: PublishSubtype): void => {
    if (isEditing) {
      return
    }
    const nextCategory = getCategoryForSubtype(nextSubtype)
    setPublishCategory(nextCategory)
    setPublishSubtype(nextSubtype)
    setTaxonomyManuallyEdited(true)
    if (isContentSubtype(nextSubtype)) {
      setLastContentSubtype(nextSubtype)
    } else {
      setLastServiceSubtype(nextSubtype)
      setDeliveryInterfaces((prev) =>
        interfacesManuallyEdited
          ? normalizeDeliveryInterfaces('service', nextSubtype, prev)
          : getDefaultDeliveryInterfaces('service', nextSubtype)
      )
    }
  }

  const handleToggleDeliveryInterface = (iface: ServiceDeliveryInterface): void => {
    if (publishCategory !== 'service') {
      return
    }
    setInterfacesManuallyEdited(true)
    setDeliveryInterfaces((prev) => {
      if (prev.includes(iface)) {
        return prev.length <= 1 ? prev : prev.filter((item) => item !== iface)
      }
      return [...prev, iface]
    })
  }

  const applyLocalPathDefaults = (nextPath: string, forceFillEmpty = false): void => {
    const trimmed = nextPath.trim()
    setLocalPathOrDsn(nextPath)
    if (isEditing || !trimmed) {
      return
    }
    if (!titleManuallyEdited || (forceFillEmpty && title.trim().length === 0)) {
      const derivedTitle = deriveTitleFromFilePath(trimmed)
      if (derivedTitle) {
        setTitle(derivedTitle)
      }
    }
    if (!slugManuallyEdited || (forceFillEmpty && slug.trim().length === 0)) {
      setSlug(deriveSlugFromFilePath(trimmed))
    }
    if (!taxonomyManuallyEdited) {
      const inferred = inferPublishTargetFromPath(trimmed)
      setPublishCategory(inferred.category)
      setPublishSubtype(inferred.subtype)
      if (isContentSubtype(inferred.subtype)) {
        setLastContentSubtype(inferred.subtype)
      } else {
        setLastServiceSubtype(inferred.subtype)
      }
      if (!interfacesManuallyEdited) {
        setDeliveryInterfaces(inferred.deliveryInterfaces)
      }
    }
  }

  return {
    publishCategory,
    publishSubtype,
    deliveryInterfaces,
    hasPrivateBackingData,
    title,
    slug,
    slugTouched,
    setSlugTouched,
    summary,
    setSummary,
    localPathOrDsn,
    visibility,
    setVisibility,
    settlementPolicy,
    setSettlementPolicy,
    currency,
    setCurrency,
    thresholdMajor,
    setThresholdMajor,
    edgeCacheEnabled,
    setEdgeCacheEnabled,
    customDomain,
    setCustomDomain,
    customDomainValid,
    parsedThresholdMinor,
    handleTitleChange,
    handleSlugChange,
    handlePublishCategoryChange,
    handlePublishSubtypeChange,
    handleToggleDeliveryInterface,
    applyLocalPathDefaults
  }
}
