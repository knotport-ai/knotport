// The Inspector's Versions: the immutable history, newest first, each with its manifest digest
// and risk tier. The owner can deprecate a published version; it stays readable but stops being
// offered as the current one.
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { shortArtifactDigest } from '../../../../../shared/network/artifact-envelope'
import type {
  ArtifactVersion,
  ArtifactVersionSummary
} from '../../../../../shared/network/artifact-registry-wire'
import { formatKnotportNetworkError } from '../ucp-error-message'
import { formatInspectorDate } from './inspector-format'
import type { InspectorArtifact } from './use-inspector-artifact'

function StateBadge({ version }: { version: ArtifactVersionSummary }): React.JSX.Element {
  const t = useTranslate()
  const label =
    version.publication_state === 'deprecated'
      ? t('ucp.inspector.versionDeprecated', 'Deprecated')
      : version.publication_state === 'revoked'
        ? t('ucp.inspector.revoked', 'Revoked')
        : t('ucp.inspector.versionPublished', 'Published')
  return (
    <Badge
      variant={version.publication_state === 'published' ? 'compactSubtle' : 'compactMuted'}
      data-inspector-version-state={version.publication_state}
    >
      {label}
    </Badge>
  )
}

export function InspectorVersionsSection({
  resourceId,
  artifact,
  canManage,
  deprecateVersion
}: {
  resourceId: string
  artifact: InspectorArtifact
  canManage: boolean
  deprecateVersion: (resourceId: string, versionId: string) => Promise<ArtifactVersion>
}): React.JSX.Element {
  const t = useTranslate()
  const [pending, setPending] = useState<string | null>(null)
  // Deprecating cannot be undone, so the first click only asks.
  const [confirming, setConfirming] = useState<string | null>(null)

  const deprecate = async (versionId: string): Promise<void> => {
    setConfirming(null)
    setPending(versionId)
    try {
      artifact.replaceVersion(await deprecateVersion(resourceId, versionId))
      toast.success(t('ucp.inspector.versionDeprecatedToast', 'Version deprecated'))
    } catch (err) {
      toast.error(formatKnotportNetworkError(err, 'update', t))
    } finally {
      setPending(null)
    }
  }

  if (artifact.status === 'loading' || artifact.status === 'idle') {
    return (
      <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        {t('ucp.inspector.versionsLoading', 'Reading versions…')}
      </div>
    )
  }
  if (artifact.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-2" data-inspector-section="versions">
        <p className="text-xs text-muted-foreground">
          {formatKnotportNetworkError(artifact.error, 'inspect', t)}
        </p>
        <Button type="button" variant="secondary-pill" size="xs" onClick={artifact.reload}>
          {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (artifact.versions.length === 0) {
    return (
      <p className="text-xs text-muted-foreground" data-inspector-section="versions">
        {t(
          'ucp.inspector.noVersions',
          'No artifact versions. Publishing a file, folder or manifest adds the first one.'
        )}
      </p>
    )
  }
  return (
    <div
      className="divide-y divide-border rounded-lg bg-surface-inner"
      data-inspector-section="versions"
    >
      {artifact.versions.map((version) => (
        <div
          key={version.id}
          data-inspector-version={version.version_label}
          className="flex items-center justify-between gap-3 px-3 py-2"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
            <span className="font-mono text-xs font-medium text-foreground">
              {version.version_label}
            </span>
            <span className="font-mono text-2xs text-muted-foreground">
              {shortArtifactDigest(version.manifest_digest)}
            </span>
            <span className="font-mono text-2xs text-muted-foreground">{version.risk_tier}</span>
            <span className="text-2xs text-muted-foreground">
              {formatInspectorDate(version.created_at) ?? ''}
            </span>
            <StateBadge version={version} />
          </div>
          {canManage && version.publication_state === 'published' ? (
            confirming === version.id ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="ghost" size="xs" onClick={() => setConfirming(null)}>
                  {t('ucp.common.cancel', 'Cancel')}
                </Button>
                <Button
                  type="button"
                  variant="secondary-pill"
                  size="xs"
                  data-inspector-deprecate-confirm={version.id}
                  onClick={() => void deprecate(version.id)}
                >
                  {t('ucp.inspector.deprecateConfirm', 'Deprecate {{version}}', {
                    version: version.version_label
                  })}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={pending !== null}
                data-inspector-deprecate={version.id}
                onClick={() => setConfirming(version.id)}
              >
                {pending === version.id ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                ) : null}
                {t('ucp.inspector.deprecate', 'Deprecate')}
              </Button>
            )
          ) : null}
        </div>
      ))}
    </div>
  )
}
