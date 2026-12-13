import { useEffect, useId, useMemo, useState } from 'react'
import { Link2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { deriveSlugFromText } from '../../../../shared/ucp/ucp-resource-defaults'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import { generateClientOperationId } from '../ucp/publish-resource-payload'
import { ucpRpc, type PublishResourceRpcInput, type PublishResourceRpcResult } from '../ucp/ucp-rpc'
import {
  addExternalArtifactLink,
  detectExternalLinkProvider,
  getExternalProviderLabel,
  parseExternalHttpUrl,
  suggestTitleFromExternalUrl,
  type ExternalArtifactLink
} from './external-artifact-links'

export type ShareExternalLinkDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  signedIn: boolean
  onSaved: (link: ExternalArtifactLink, publishedResource?: NetworkResource | null) => void
  publishResource?: (input: PublishResourceRpcInput) => Promise<PublishResourceRpcResult>
}

function makeSlugForExternalLink(title: string): string {
  const base = deriveSlugFromText(title)
  if (base.length >= 3) {
    return base.slice(0, 63)
  }
  return `shared-${Math.random().toString(36).slice(2, 8)}`
}

export function ShareExternalLinkDialog({
  open,
  onOpenChange,
  signedIn,
  onSaved,
  publishResource = ucpRpc.publishResource
}: ShareExternalLinkDialogProps): React.JSX.Element {
  const t = useTranslate()
  const urlId = useId()
  const titleId = useId()
  const summaryId = useId()
  const publishToggleId = useId()

  const [rawUrl, setRawUrl] = useState('')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [alsoPublish, setAlsoPublish] = useState(false)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    setRawUrl('')
    setTitle('')
    setSummary('')
    setAlsoPublish(false)
    setUrlError(null)
    setSubmitting(false)
  }, [open])

  const detectedProvider = useMemo(() => detectExternalLinkProvider(rawUrl), [rawUrl])
  const suggestedTitle = useMemo(
    () => (detectedProvider ? suggestTitleFromExternalUrl(rawUrl, detectedProvider) : ''),
    [rawUrl, detectedProvider]
  )

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const parsed = parseExternalHttpUrl(rawUrl)
    if (!parsed || !detectedProvider) {
      setUrlError(
        t('artifacts.shareLink.invalidUrl', 'Enter a valid http:// or https:// share link.')
      )
      return
    }

    setUrlError(null)
    setSubmitting(true)
    const resolvedTitle = title.trim() || suggestTitleFromExternalUrl(parsed.href, detectedProvider)
    const trimmedSummary = summary.trim()
    let publishedResource: NetworkResource | null = null

    try {
      if (signedIn && alsoPublish) {
        try {
          const published = await publishResource({
            owner_kind: 'account',
            client_operation_id: generateClientOperationId(),
            resource_slug: makeSlugForExternalLink(resolvedTitle),
            resource_kind: 'website',
            title: resolvedTitle.slice(0, 120),
            summary: (trimmedSummary ? `${trimmedSummary}\n${parsed.href}` : parsed.href).slice(
              0,
              1000
            ),
            tags: [detectedProvider, 'external-link'],
            assigned_bot_ids: [],
            visibility_tier: 'unlisted_link',
            settlement_policy: 'owner_approval',
            currency: 'USD',
            payment_mode: 'test_mock',
            catalog_edge_cache_enabled: false,
            localPathOrDsn: parsed.href
          })
          publishedResource = published.resource
        } catch {
          toast.error(
            t(
              'artifacts.shareLink.publishFallback',
              'Saved locally, but could not publish to Knotport Network.'
            )
          )
        }
      }

      const saved = addExternalArtifactLink({
        title: resolvedTitle,
        url: parsed.href,
        summary: trimmedSummary,
        publishedResourceId: publishedResource?.resource_id ?? null
      })
      onSaved(saved, publishedResource)
      toast.success(
        publishedResource
          ? t(
              'artifacts.shareLink.savedAndPublished',
              'Link saved and published to Knotport Network'
            )
          : t('artifacts.shareLink.saved', 'Link saved to My published')
      )
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <Link2 className="size-4 text-muted-foreground" aria-hidden />
              <span>{t('artifacts.shareLink.title', 'Share external link')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'artifacts.shareLink.description',
              'Save an OpenAI, Claude, GitHub, or any web share link to your published list. Works offline or signed out.'
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={urlId} variant="dialog-field">
                {t('artifacts.shareLink.urlLabel', 'Share link URL')}
              </Label>
              {detectedProvider ? (
                <Badge variant="compactOutline" data-external-provider-badge={detectedProvider}>
                  {getExternalProviderLabel(detectedProvider)}
                </Badge>
              ) : null}
            </div>
            <Input
              id={urlId}
              type="url"
              density="compact"
              value={rawUrl}
              onChange={(e) => {
                setRawUrl(e.target.value)
                if (urlError) {
                  setUrlError(null)
                }
              }}
              placeholder={t(
                'artifacts.shareLink.urlPlaceholder',
                'https://chatgpt.com/share/... or https://claude.ai/share/...'
              )}
              aria-invalid={urlError ? true : undefined}
              autoFocus
            />
            {urlError ? (
              <p role="alert" className="text-2xs text-destructive">
                {urlError}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={titleId} variant="dialog-field">
              {t('artifacts.shareLink.titleLabel', 'Title')}
            </Label>
            <Input
              id={titleId}
              type="text"
              density="compact"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                suggestedTitle ||
                t('artifacts.shareLink.titlePlaceholder', 'Auto-filled from link if left blank')
              }
              maxLength={120}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={summaryId} variant="dialog-field">
              {t('artifacts.shareLink.summaryLabel', 'Summary (optional)')}
            </Label>
            <Textarea
              id={summaryId}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={t(
                'artifacts.shareLink.summaryPlaceholder',
                'Short note about what this link contains'
              )}
              rows={2}
              maxLength={400}
              className="min-h-14 resize-none"
            />
          </div>

          {signedIn ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <Label htmlFor={publishToggleId} variant="dialog-field">
                  {t('artifacts.shareLink.alsoPublishLabel', 'Also publish to Knotport Network')}
                </Label>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'artifacts.shareLink.alsoPublishHint',
                    'Creates an unlisted Knotport Network website entry for this link.'
                  )}
                </p>
              </div>
              <Switch
                id={publishToggleId}
                size="compact"
                checked={alsoPublish}
                onCheckedChange={setAlsoPublish}
              />
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              {t('artifacts.shareLink.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              {signedIn && alsoPublish
                ? t('artifacts.shareLink.saveAndPublish', 'Save & publish')
                : t('artifacts.shareLink.save', 'Save link')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
