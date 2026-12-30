// A row in My published for something shared outside Knotport Network (an HTML artifact or a
// Skill package). It is listed so everything shared is in one place; it is managed where it lives.
import { Check, Copy, ExternalLink, FileText, Package } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openArtifactInBrowser } from './artifact-link-actions'
import { formatShortDate } from './ArtifactsMyRows'

export function ArtifactsReadOnlyRow({
  kind,
  title,
  summary,
  url,
  dateIso,
  copied,
  onCopy
}: {
  kind: 'artifact' | 'skill'
  title: string
  summary?: string
  url: string
  dateIso: string | null
  copied: boolean
  onCopy: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = kind === 'artifact' ? FileText : Package
  const dateLabel = formatShortDate(dateIso)
  const managedIn =
    kind === 'artifact'
      ? t('artifacts.network.managedInArtifacts', 'Shared artifact. Manage it in Artifacts.')
      : t('artifacts.network.managedInSkills', 'Shared Skill. Manage it in Skills.')

  return (
    <div
      data-artifact-row-kind={kind}
      title={managedIn}
      className={cn(
        'flex items-start justify-between gap-3 py-2.5 transition-colors hover:bg-accent/40',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
          <Badge variant="compactMuted">
            {kind === 'artifact'
              ? t('artifacts.network.artifactBadge', 'Artifact')
              : t('artifacts.network.skillBadge', 'Skill')}
          </Badge>
          <Badge variant="compactOutline">
            {t('artifacts.network.readOnlyBadge', 'View only')}
          </Badge>
        </div>
        {summary ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{summary}</p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
          <SmartTruncate mode="url" text={url} className="font-mono" />
          {dateLabel ? <span className="shrink-0 tabular-nums">{dateLabel}</span> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onCopy(url)}
          aria-label={t('artifacts.network.copyLink', 'Copy link')}
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => openArtifactInBrowser(url)}
          aria-label={t('artifacts.network.openLink', 'Open link')}
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  )
}
