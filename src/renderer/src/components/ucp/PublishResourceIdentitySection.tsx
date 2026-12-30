// Title, description, slug, and live canonical address preview fields for PublishResourceDialog.
import { Check, Copy, Globe } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import type { FormattedUcpAddresses } from '../../../../shared/ucp/ucp-address'

export function PublishResourceIdentityFields({
  isService,
  isEditing,
  title,
  onTitleChange,
  summary,
  onSummaryChange,
  slug,
  onSlugChange,
  onSlugBlur,
  showSlugError,
  addressPreview,
  placeholderUri,
  copiedField,
  onCopy,
  lanOnly
}: {
  isService: boolean
  isEditing: boolean
  title: string
  onTitleChange: (next: string) => void
  summary: string
  onSummaryChange: (next: string) => void
  slug: string
  onSlugChange: (next: string) => void
  onSlugBlur: () => void
  showSlugError: boolean
  addressPreview: { formatted: FormattedUcpAddresses | null; error: string | null }
  placeholderUri: string
  copiedField: 'knotport' | 'https' | null
  onCopy: (field: 'knotport' | 'https', value: string) => void
  lanOnly: boolean
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ucp-resource-title" variant="dialog-field">
          {t('ucp.publish.titleLabel', 'Display title')}
        </Label>
        <Input
          id="ucp-resource-title"
          density="compact"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder={
            isService
              ? t('ucp.publish.titlePlaceholder', 'Ceramic Studio Store')
              : t('ucp.publish.contentTitlePlaceholder', 'Studio Handbook')
          }
          required
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ucp-resource-summary" variant="dialog-field">
          {t('ucp.publish.descriptionLabel', 'Description (optional)')}
        </Label>
        <Textarea
          id="ucp-resource-summary"
          value={summary}
          onChange={(e) => onSummaryChange(e.target.value)}
          placeholder={
            isService
              ? t(
                  'ucp.publish.summaryPlaceholder',
                  'Briefly describe what people or agents can browse, book, or call.'
                )
              : t(
                  'ucp.publish.contentSummaryPlaceholder',
                  'Briefly describe what this page, doc, or file collection covers.'
                )
          }
          rows={2}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ucp-resource-slug" variant="dialog-field">
          {t('ucp.publish.slugLabel', 'Resource slug')}
        </Label>
        <Input
          id="ucp-resource-slug"
          variant="code"
          density="compact"
          value={slug}
          onChange={(e) => onSlugChange(e.target.value)}
          onBlur={onSlugBlur}
          placeholder={isService ? 'ceramic-studio-store' : 'studio-handbook'}
          disabled={isEditing}
          aria-invalid={showSlugError}
        />
        <AddressPreviewBox
          formatted={addressPreview.formatted}
          placeholderUri={placeholderUri}
          error={addressPreview.error}
          showError={showSlugError}
          copiedField={copiedField}
          onCopy={onCopy}
          lanOnly={lanOnly}
        />
      </div>
    </>
  )
}

export function AddressPreviewBox({
  formatted,
  placeholderUri,
  error,
  showError,
  copiedField,
  onCopy,
  lanOnly = false
}: {
  formatted: FormattedUcpAddresses | null
  placeholderUri: string
  error: string | null
  showError: boolean
  copiedField: 'knotport' | 'https' | null
  onCopy: (field: 'knotport' | 'https', value: string) => void
  lanOnly?: boolean
}): React.JSX.Element {
  const t = useTranslate()

  if (showError && (error || !formatted)) {
    return (
      <div
        role="alert"
        data-ucp-address-error=""
        className="rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
      >
        {error ?? t('ucp.publish.invalidSlug', 'Enter a valid lowercase slug (3–63 characters).')}
      </div>
    )
  }

  if (!formatted) {
    return (
      <div
        data-ucp-address-placeholder=""
        className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/25 px-2.5 py-1.5 text-2xs text-muted-foreground"
      >
        <Globe className="size-3 shrink-0" aria-hidden />
        <span className="truncate font-mono">{placeholderUri}</span>
      </div>
    )
  }

  return (
    <div
      data-ucp-address-preview=""
      className="flex flex-col gap-0.5 rounded-md border border-border bg-muted/35 px-2.5 py-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-xs text-foreground">
            {formatted.knotportUri}
          </span>
          {lanOnly ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
              {t('ucp.publish.lanOnlyBadge', 'LAN node')}
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => onCopy('knotport', formatted.knotportUri)}
          aria-label={t('ucp.common.copyKnotportUri', 'Copy knotport address')}
        >
          {copiedField === 'knotport' ? (
            <Check className="size-3" aria-hidden />
          ) : (
            <Copy className="size-3" aria-hidden />
          )}
        </Button>
      </div>
      {lanOnly ? (
        <span className="truncate pl-[18px] text-2xs text-muted-foreground">
          {t(
            'ucp.publish.lanOnlyAddressNote',
            'Local & LAN node ID · Sign in to publish with a knotport.com URL.'
          )}
        </span>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <SmartTruncate
            mode="url"
            text={formatted.httpsUrl}
            className="ml-[18px] font-mono text-2xs text-muted-foreground"
          />
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onCopy('https', formatted.httpsUrl)}
            aria-label={t('ucp.common.copyHttpsUrl', 'Copy HTTPS address')}
          >
            {copiedField === 'https' ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <Copy className="size-3" aria-hidden />
            )}
          </Button>
        </div>
      )}
    </div>
  )
}
