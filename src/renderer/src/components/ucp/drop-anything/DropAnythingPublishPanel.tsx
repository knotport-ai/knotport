// Publish anything to Knotport Network as a machine artifact. The first step is the item itself,
// not a choice of category: the app reads its envelope and runs the preflight, the Lens shows what
// was read, and every human field (title, summary, version) is optional.
import { useMemo, useState } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ArtifactPublishOutcomeView } from '../../../../../shared/network/artifact-preview-view'
import type { NetworkResource, VisibilityLevel } from '../../../../../shared/ucp/ucp-wire'
import { ArtifactLensView } from '../artifact-lens/ArtifactLensView'
import { networkArtifactRpc, type ArtifactSourceInput } from '../network-artifact-rpc'
import { ucpRpc } from '../ucp-rpc'
import { formatKnotportNetworkError } from '../ucp-error-message'
import { getVisibilityLabel } from '../ucp-format'
import { ArtifactDropZone } from './ArtifactDropZone'
import { ArtifactPreflightList } from './ArtifactPreflightList'
import { useArtifactPreview } from './use-artifact-preview'

const VISIBILITIES: readonly VisibilityLevel[] = [
  'private',
  'contacts',
  'unlisted_link',
  'public_discoverable'
]

export type DropAnythingPublishPanelProps = {
  onClose: () => void
  onUseListing: () => void
  onPublished?: (outcome: ArtifactPublishOutcomeView) => void
  /** The listing the version was published under, read back for the caller's list. */
  onPublishedResource?: (resource: NetworkResource) => void
  initialSource?: ArtifactSourceInput | null
  initialLine?: string
  extract?: typeof networkArtifactRpc.extract
  publish?: typeof networkArtifactRpc.publish
  pickLocalPath?: () => Promise<string | null>
  pickLocalDirectory?: () => Promise<string | null>
}

export function DropAnythingPublishPanel({
  onClose,
  onUseListing,
  onPublished,
  onPublishedResource,
  initialSource = null,
  initialLine = '',
  extract = networkArtifactRpc.extract,
  publish = networkArtifactRpc.publish,
  pickLocalPath,
  pickLocalDirectory
}: DropAnythingPublishPanelProps): React.JSX.Element {
  const t = useTranslate()
  const [line, setLine] = useState(initialLine)
  const [source, setSource] = useState<ArtifactSourceInput | null>(initialSource)
  const [proseOpen, setProseOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [versionLabel, setVersionLabel] = useState('')
  const [visibility, setVisibility] = useState<VisibilityLevel>('private')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const prose = useMemo(() => ({ title, summary, versionLabel }), [title, summary, versionLabel])
  const { preview, loading, error } = useArtifactPreview(source, prose, extract)
  const canPublish = Boolean(source && preview?.preflight.ok) && !loading && !submitting

  const submit = async (): Promise<void> => {
    if (!source || !canPublish) {
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    await runWithFinally(
      async () => {
        try {
          const outcome = await publish(source, {
            ...(title.trim() ? { title: title.trim() } : {}),
            ...(summary.trim() ? { summary: summary.trim() } : {}),
            ...(versionLabel.trim() ? { versionLabel: versionLabel.trim() } : {}),
            visibility
          })
          onPublished?.(outcome)
          if (outcome.status === 'registry_unavailable') {
            toast.warning(outcome.message)
          }
          if (outcome.status !== 'dry_run' && onPublishedResource) {
            void ucpRpc.getResource(outcome.resourceId).then(onPublishedResource, () => undefined)
          }
          onClose()
        } catch (err) {
          setSubmitError(formatKnotportNetworkError(err, 'publish', t))
        }
      },
      () => setSubmitting(false)
    )
  }

  return (
    <>
      <div className="shrink-0 px-5 pt-5 pb-3">
        <DialogHeader>
          <DialogTitle>{t('ucp.publish.title', 'Publish to Knotport Network')}</DialogTitle>
          <DialogDescription>
            {t(
              'ucp.artifact.description',
              'Agents read the machine envelope; people read the Lens. Nothing leaves this computer until you publish.'
            )}
          </DialogDescription>
        </DialogHeader>
      </div>
      <div
        data-artifact-publish-body=""
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto scroll-stable px-5 pt-1 pb-2 scrollbar-sleek"
      >
        <ArtifactDropZone
          line={line}
          onLineChange={setLine}
          onSource={setSource}
          pickLocalPath={pickLocalPath}
          pickLocalDirectory={pickLocalDirectory}
        />
        {loading && !preview ? (
          <div className="flex items-center gap-2 px-1 py-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {t('ucp.artifact.reading', 'Reading the envelope…')}
          </div>
        ) : null}
        {error && !preview ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {formatKnotportNetworkError(error, 'publish', t)}
          </p>
        ) : null}
        {preview ? (
          <>
            <ArtifactLensView
              envelope={preview.envelope}
              digest={preview.digest}
              formats={{ inputs: preview.analysis.inputs, outputs: preview.analysis.outputs }}
              visibility={getVisibilityLabel(visibility, t)}
            />
            <ArtifactPreflightList
              preflight={preview.preflight}
              omitted={preview.analysis.omitted}
            />
          </>
        ) : null}
        <button
          type="button"
          aria-expanded={proseOpen}
          onClick={() => setProseOpen((prev) => !prev)}
          className="flex items-center gap-1 self-start rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown
            className={
              proseOpen
                ? 'size-3.5 rotate-180 transition-transform'
                : 'size-3.5 transition-transform'
            }
            aria-hidden
          />
          {t('ucp.artifact.proseToggle', 'Title, summary and version (optional)')}
        </button>
        {proseOpen ? (
          <div className="flex flex-col gap-2">
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t('ucp.artifact.titlePlaceholder', 'Title (derived from the manifest)')}
              aria-label={t('ucp.artifact.titleLabel', 'Title')}
              density="compact"
            />
            <Textarea
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder={t(
                'ucp.artifact.summaryPlaceholder',
                'Summary (derived from the manifest)'
              )}
              aria-label={t('ucp.artifact.summaryLabel', 'Summary')}
              rows={2}
            />
            <Input
              value={versionLabel}
              onChange={(event) => setVersionLabel(event.target.value)}
              placeholder="0.1.0"
              aria-label={t('ucp.artifact.versionLabel', 'Version')}
              density="compact"
              variant="code"
              className="w-32"
            />
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t('ucp.artifact.visibility', 'Who can find it')}
          </span>
          <Select
            value={visibility}
            onValueChange={(next) =>
              setVisibility(VISIBILITIES.find((level) => level === next) ?? 'private')
            }
          >
            <SelectTrigger size="xs" aria-label={t('ucp.artifact.visibility', 'Who can find it')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VISIBILITIES.map((level) => (
                <SelectItem key={level} value={level}>
                  {getVisibilityLabel(level, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {submitError ? (
        <div className="shrink-0 px-5 pt-1 pb-2">
          <p
            role="alert"
            className="rounded-md bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
          >
            {submitError}
          </p>
        </div>
      ) : null}
      <DialogFooter
        variant="bar"
        className="shrink-0"
        start={
          <Button type="button" variant="ghost" size="sm" onClick={onUseListing}>
            {t('ucp.artifact.useListing', 'Host a page or live service instead')}
          </Button>
        }
      >
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
          {t('ucp.common.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canPublish}
          onClick={() => void submit()}
          busy={submitting}
        >
          {t('artifacts.network.publishButton', 'Publish')}
        </Button>
      </DialogFooter>
    </>
  )
}
