// Publishing to the Knotport Network: anything as a machine artifact (Drop-Anything), or a hosted
// Content or Service listing, which is also where a published resource is edited.
import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PublishCategory, PublishSubtype } from '../../../../shared/ucp/publish-taxonomy'
import type {
  NetworkResource,
  ResourceKind,
  ResourceOwnerKind
} from '../../../../shared/ucp/ucp-wire'
import { useAppStore } from '@/store/index'
import { useUcpOwnerIdentity } from './use-ucp-owner-handle'
import { formatKnotportNetworkError } from './ucp-error-message'
import {
  buildPublishResourceInput,
  buildUpdateResourcePatch,
  usePublishLocalPathPicker,
  usePublishResourceFormState
} from './use-publish-local-path-picker'
import {
  buildAddressPreview,
  buildPlaceholderUcpUri,
  getPublishSubtypeShortLabel,
  getSettlementPolicyLabel
} from './ucp-format'
import { ucpRpc, type PublishResourceRpcInput, type PublishResourceRpcResult } from './ucp-rpc'
import { DropAnythingPublishPanel } from './drop-anything/DropAnythingPublishPanel'
import { PublishListingHeader } from './drop-anything/PublishListingHeader'
import { PublishResourceAdvancedSection } from './PublishResourceAdvancedSection'
import { CustomDomainFieldSection } from './CustomDomainSetupCard'
import type { CustomDomainAgentHandoffPayload } from './custom-domain-agent-handoff'
import {
  FileShareSourcePill,
  LocalSourcePickerField,
  PublishResourceIdentityFields,
  VisibilityPickerSection
} from './PublishResourceFormSections'
import {
  PublishCategorySwitcher,
  PublishSubtypeSelector,
  ServiceDeliveryInterfacesSection
} from './PublishTaxonomyControls'

const EMPTY_BOT_IDS: readonly string[] = []

export type PublishResourceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  ownerKind: ResourceOwnerKind
  ownerHandle?: string
  groupSlug?: string
  ownerConversationId?: string | null
  assignedBotIds?: readonly string[]
  existingResource?: NetworkResource | null
  /** Pre-filled local file or folder path when opened from File Explorer right-click share. */
  initialLocalPath?: string | null
  initialTitle?: string
  initialSlug?: string
  initialCategory?: PublishCategory
  initialSubtype?: PublishSubtype
  initialResourceKind?: ResourceKind
  defaultAdvancedOpen?: boolean
  onPublished?: (resource: NetworkResource) => void
  publishResource?: (input: PublishResourceRpcInput) => Promise<PublishResourceRpcResult>
  updateResource?: (
    resourceId: string,
    patch: Partial<PublishResourceRpcInput>
  ) => Promise<NetworkResource>
  pickLocalPath?: () => Promise<string | null>
  pickLocalDirectory?: () => Promise<string | null>
  onDelegateDnsToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
}

export function PublishResourceDialog({
  open,
  onOpenChange,
  ownerKind,
  ownerHandle = '',
  groupSlug = '',
  ownerConversationId = null,
  assignedBotIds = EMPTY_BOT_IDS,
  existingResource = null,
  initialLocalPath = null,
  initialTitle,
  initialSlug,
  initialCategory,
  initialSubtype,
  initialResourceKind,
  defaultAdvancedOpen = false,
  onPublished,
  publishResource = ucpRpc.publishResource,
  updateResource = ucpRpc.updateResource,
  pickLocalPath,
  pickLocalDirectory,
  onDelegateDnsToAgent
}: PublishResourceDialogProps): React.JSX.Element {
  const t = useTranslate()
  const identity = useUcpOwnerIdentity()
  const resolvedOwnerHandle = ownerHandle.trim() || identity.handle
  const lanOnly = !identity.isSignedIn && resolvedOwnerHandle === identity.localNodeId
  const openSignIn = (): void => {
    onOpenChange(false)
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
    state.openSettingsPage()
  }
  const isEditing = existingResource !== null
  const normalizedInitialPath = initialLocalPath?.trim() ?? ''

  const form = usePublishResourceFormState({
    ownerKind,
    existingResource,
    normalizedInitialPath,
    initialTitle,
    initialSlug,
    initialCategory,
    initialSubtype,
    initialResourceKind
  })

  const [submitAttempted, setSubmitAttempted] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(defaultAdvancedOpen)
  const [copiedField, setCopiedField] = useState<'knotport' | 'https' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  // Anything opened without a file or a category starts from the item, not from a category choice.
  const [artifactMode, setArtifactMode] = useState(
    !isEditing && !normalizedInitialPath && !initialCategory
  )

  const addressPreview = useMemo(
    () =>
      buildAddressPreview({
        slug: form.slug,
        ownerKind,
        groupSlug,
        ownerHandle: resolvedOwnerHandle,
        t
      }),
    [form.slug, ownerKind, groupSlug, resolvedOwnerHandle, t]
  )

  const placeholderUri = buildPlaceholderUcpUri({
    ownerKind,
    groupSlug,
    ownerHandle: resolvedOwnerHandle
  })
  const showSlugError = (form.slugTouched || submitAttempted) && addressPreview.formatted === null
  const isService = form.publishCategory === 'service'
  const canSubmit =
    !submitting &&
    form.title.trim().length > 0 &&
    addressPreview.formatted !== null &&
    form.customDomainValid &&
    (!isService || form.deliveryInterfaces.length > 0) &&
    (!isService ||
      form.settlementPolicy !== 'auto_accept_below_threshold' ||
      form.parsedThresholdMinor !== null)

  const picker = usePublishLocalPathPicker({
    pickLocalPath,
    pickLocalDirectory,
    onPicked: (picked) => form.applyLocalPathDefaults(picked, true)
  })

  const handleCopy = (field: 'knotport' | 'https', value: string): void => {
    void navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setCopiedField(field)
        setTimeout(() => setCopiedField(null), 1_500)
      })
      .catch(() => toast.error(t('ucp.common.copyFailed', 'Could not copy address')))
  }

  const handleSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setSubmitAttempted(true)
    if (!canSubmit) {
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    await runWithFinally(
      async () => {
        try {
          const shared = {
            publishCategory: form.publishCategory,
            publishSubtype: form.publishSubtype,
            deliveryInterfaces: form.deliveryInterfaces,
            title: form.title,
            summary: form.summary,
            visibility: form.visibility,
            lanOnly,
            settlementPolicy: form.settlementPolicy,
            parsedThresholdMinor: form.parsedThresholdMinor,
            currency: form.currency,
            edgeCacheEnabled: form.edgeCacheEnabled,
            customDomain: form.customDomain
          }
          if (isEditing && existingResource) {
            const updated = await updateResource(
              existingResource.resource_id,
              buildUpdateResourcePatch({
                ...shared,
                existingTags: existingResource.tags,
                existingCustomDomain: existingResource.custom_domain
              })
            )
            onPublished?.(updated)
          } else {
            const result = await publishResource(
              buildPublishResourceInput({
                ...shared,
                ownerKind,
                ownerConversationId,
                groupSlug,
                slug: form.slug,
                assignedBotIds,
                localPathOrDsn: form.localPathOrDsn
              })
            )
            onPublished?.(result.resource)
          }
          onOpenChange(false)
        } catch (err) {
          setSubmitError(formatKnotportNetworkError(err, isEditing ? 'update' : 'publish', t))
        }
      },
      () => setSubmitting(false)
    )
  }

  const existingDomainUnchanged =
    existingResource !== null &&
    existingResource.custom_domain === form.customDomain.trim().toLowerCase()
  const advancedSummary = `${getPublishSubtypeShortLabel(form.publishSubtype, t)} · ${getSettlementPolicyLabel(form.settlementPolicy, t)}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Pin top edge so expanding Advanced options grows downward instead of re-centering and shifting focus targets. */}
      <DialogContent
        size="form"
        surface="panel"
        className="top-[max(1.5rem,calc(50%-340px))] flex max-h-[min(680px,calc(100dvh-3rem))] translate-y-0 flex-col overflow-hidden"
      >
        {artifactMode ? (
          <DropAnythingPublishPanel
            onClose={() => onOpenChange(false)}
            onUseListing={() => setArtifactMode(false)}
            onPublishedResource={onPublished}
            pickLocalPath={pickLocalPath}
            pickLocalDirectory={pickLocalDirectory}
          />
        ) : (
          <>
            <PublishListingHeader
              isEditing={isEditing}
              {...(isEditing ? {} : { onUseArtifact: () => setArtifactMode(true) })}
            />

            <form
              id="ucp-publish-form"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
              onSubmit={(e) => void handleSubmit(e)}
            >
              <div
                data-ucp-publish-body=""
                className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 pt-1 pb-2 scrollbar-sleek"
              >
                <PublishCategorySwitcher
                  value={form.publishCategory}
                  onChange={form.handlePublishCategoryChange}
                  disabled={isEditing}
                />

                <PublishSubtypeSelector
                  category={form.publishCategory}
                  value={form.publishSubtype}
                  onChange={form.handlePublishSubtypeChange}
                  disabled={isEditing}
                />

                {isService ? (
                  <ServiceDeliveryInterfacesSection
                    value={form.deliveryInterfaces}
                    onToggle={form.handleToggleDeliveryInterface}
                  />
                ) : null}

                {!isEditing && normalizedInitialPath ? (
                  <FileShareSourcePill
                    localPath={form.localPathOrDsn.trim() || normalizedInitialPath}
                    publishSubtype={form.publishSubtype}
                    showPrivateBackingNote={form.hasPrivateBackingData}
                    onBrowse={picker.canBrowseFileOrDir ? picker.browseLocalPath : undefined}
                  />
                ) : !isEditing ? (
                  <LocalSourcePickerField
                    publishCategory={form.publishCategory}
                    value={form.localPathOrDsn}
                    onChange={(next) => form.applyLocalPathDefaults(next)}
                    onBrowse={picker.canBrowseFileOrDir ? picker.browseLocalPath : undefined}
                    onBrowseFolder={
                      picker.canBrowseSeparateFolder ? picker.browseLocalFolder : undefined
                    }
                    picking={picker.picking}
                    showPrivateBackingNote={form.hasPrivateBackingData}
                  />
                ) : null}

                <PublishResourceIdentityFields
                  isService={isService}
                  isEditing={isEditing}
                  title={form.title}
                  onTitleChange={form.handleTitleChange}
                  summary={form.summary}
                  onSummaryChange={form.setSummary}
                  slug={form.slug}
                  onSlugChange={form.handleSlugChange}
                  onSlugBlur={() => {
                    if (form.slug.trim().length > 0) {
                      form.setSlugTouched(true)
                    }
                  }}
                  showSlugError={showSlugError}
                  addressPreview={addressPreview}
                  placeholderUri={placeholderUri}
                  copiedField={copiedField}
                  onCopy={handleCopy}
                  lanOnly={lanOnly}
                />

                <VisibilityPickerSection
                  value={form.visibility}
                  onChange={form.setVisibility}
                  publishCategory={form.publishCategory}
                  lanOnly={lanOnly}
                  onSignIn={openSignIn}
                />

                <CustomDomainFieldSection
                  value={form.customDomain}
                  onChange={form.setCustomDomain}
                  status={
                    existingDomainUnchanged ? existingResource.custom_domain_status : 'pending'
                  }
                  dnsTarget={existingResource?.dns_target}
                  verificationToken={
                    existingDomainUnchanged
                      ? existingResource.custom_domain_verification_token
                      : null
                  }
                  resourceTitle={form.title.trim() || null}
                  resourceId={existingResource?.resource_id ?? null}
                  canonicalUri={addressPreview.formatted?.knotportUri ?? null}
                  assignedBotIds={assignedBotIds}
                  onDelegateToAgent={onDelegateDnsToAgent}
                  onCloseSurface={() => onOpenChange(false)}
                />

                {isService ? (
                  <PublishResourceAdvancedSection
                    advancedOpen={advancedOpen}
                    onToggleAdvanced={() => setAdvancedOpen((prev) => !prev)}
                    advancedSummary={advancedSummary}
                    settlementPolicy={form.settlementPolicy}
                    onSettlementPolicyChange={form.setSettlementPolicy}
                    currency={form.currency}
                    onCurrencyChange={form.setCurrency}
                    thresholdMajor={form.thresholdMajor}
                    onThresholdMajorChange={form.setThresholdMajor}
                    edgeCacheEnabled={form.edgeCacheEnabled}
                    onEdgeCacheChange={form.setEdgeCacheEnabled}
                    isPublic={form.visibility === 'public_discoverable'}
                  />
                ) : null}
              </div>

              {submitError ? (
                <div data-ucp-publish-error="" className="shrink-0 px-5 pt-1 pb-2">
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
                  >
                    {submitError}
                  </div>
                </div>
              ) : null}

              <DialogFooter variant="bar" className="shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  disabled={submitting}
                >
                  {t('ucp.common.cancel', 'Cancel')}
                </Button>
                <Button type="submit" size="sm" disabled={!canSubmit}>
                  {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {isEditing
                    ? t('ucp.publish.saveChanges', 'Save changes')
                    : lanOnly
                      ? t('ucp.publish.submitLan', 'Publish on LAN')
                      : t('ucp.publish.submitNetwork', 'Publish to Knotport Network')}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
