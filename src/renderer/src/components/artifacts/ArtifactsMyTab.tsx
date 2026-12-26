// My published: everything this account shares, in one list. Network resources and saved links
// are managed here; shared artifacts and Skills are listed read-only beside them.
import { useMemo, useState } from 'react'
import { AlertCircle, Link2, Search, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RAIL_PAGE_GUTTER_X, RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import type { SkillCloudOwnedShare } from '../../../../shared/skills/sharing/skill-cloud-contract'
import {
  CONTENT_SUBTYPES,
  SERVICE_SUBTYPES,
  type PublishSubtype
} from '../../../../shared/ucp/publish-taxonomy'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import { getPublishSubtypeShortLabel } from '../ucp/ucp-format'
import type { ExternalArtifactLink } from './external-artifact-links'
import { ArtifactsExternalLinkRow, ArtifactsNetworkResourceRow } from './ArtifactsMyRows'
import { ArtifactsReadOnlyRow } from './ArtifactsReadOnlyRow'
import {
  buildMyPublishedRows,
  filterMyPublishedRows,
  type MyFilterKind,
  type MyPublishedRow
} from './my-published-rows'

export type ArtifactsMyTabProps = {
  resources: readonly NetworkResource[]
  externalLinks: readonly ExternalArtifactLink[]
  artifacts?: readonly ArtifactListItem[]
  skillShares?: readonly SkillCloudOwnedShare[]
  signedIn: boolean
  loading: boolean
  /** The Network list could not be read; the tab says so instead of looking empty. */
  error?: string | null
  /** Shared artifacts or Skills could not be read. */
  elsewhereError?: string | null
  onRetry?: () => void
  busyResourceId: string | null
  onOpenPublish: () => void
  onOpenShareLink: () => void
  onInspectResource?: (resource: NetworkResource) => void
  onEditResource: (resource: NetworkResource) => void
  onUnpublishResource: (resource: NetworkResource) => void
  onRemoveExternalLink: (id: string) => void
  /** Sits above the list, such as the requests that wait for the owner's sign-off. */
  leadingPane?: React.ReactNode
}

export function ArtifactsMyTab({
  resources,
  externalLinks,
  artifacts,
  skillShares,
  signedIn,
  loading,
  error = null,
  elsewhereError = null,
  onRetry,
  busyResourceId,
  onOpenPublish,
  onOpenShareLink,
  onInspectResource,
  onEditResource,
  onUnpublishResource,
  onRemoveExternalLink,
  leadingPane = null
}: ArtifactsMyTabProps): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<MyFilterKind>('all')
  const [subtypeFilter, setSubtypeFilter] = useState<PublishSubtype | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const copyText = (key: string, value: string): void => {
    const write = window.api?.ui?.writeClipboardText
      ? window.api.ui.writeClipboardText(value)
      : navigator.clipboard?.writeText(value)
    void Promise.resolve(write)
      .then(() => {
        setCopiedId(key)
        setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1_500)
        toast.success(t('artifacts.network.copied', 'Link copied'))
      })
      .catch(() => {
        toast.error(t('artifacts.network.copyFailed', 'Could not copy link'))
      })
  }

  const allRows = useMemo(
    () => buildMyPublishedRows({ resources, externalLinks, artifacts, skillShares }),
    [artifacts, externalLinks, resources, skillShares]
  )
  const filteredRows = useMemo(
    () => filterMyPublishedRows(allRows, filter, subtypeFilter, query),
    [allRows, filter, query, subtypeFilter]
  )

  const renderRow = (row: MyPublishedRow): React.JSX.Element => {
    switch (row.kind) {
      case 'resource':
        return (
          <ArtifactsNetworkResourceRow
            key={row.key}
            resource={row.resource}
            signedIn={signedIn}
            busy={busyResourceId === row.resource.resource_id}
            copied={copiedId === row.key}
            onInspect={onInspectResource}
            onCopy={(uri) => copyText(row.key, uri)}
            onEdit={onEditResource}
            onUnpublish={onUnpublishResource}
          />
        )
      case 'external':
        return (
          <ArtifactsExternalLinkRow
            key={row.key}
            link={row.link}
            copied={copiedId === row.key}
            onCopy={(url) => copyText(row.key, url)}
            onRemove={onRemoveExternalLink}
          />
        )
      case 'artifact':
        return (
          <ArtifactsReadOnlyRow
            key={row.key}
            kind="artifact"
            title={
              row.item.artifact.title ??
              row.item.artifact.originalFileName ??
              row.item.artifact.slug
            }
            url={row.item.shareUrl}
            dateIso={row.item.artifact.updatedAt}
            copied={copiedId === row.key}
            onCopy={(url) => copyText(row.key, url)}
          />
        )
      case 'skill':
        return (
          <ArtifactsReadOnlyRow
            key={row.key}
            kind="skill"
            title={row.share.name}
            summary={row.share.description}
            url={row.share.url}
            dateIso={row.share.createdAt}
            copied={copiedId === row.key}
            onCopy={(url) => copyText(row.key, url)}
          />
        )
    }
  }

  const notice = error ?? elsewhereError
  const noticeBanner = notice ? (
    <div
      role="status"
      data-artifacts-my-error=""
      className={cn(
        'flex items-center gap-2 py-2 text-xs text-muted-foreground',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <AlertCircle className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{notice}</span>
      {onRetry ? (
        <Button type="button" variant="ghost" size="xs" onClick={onRetry}>
          {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
        </Button>
      ) : null}
    </div>
  ) : null

  const filterPills: { id: MyFilterKind; label: string }[] = [
    { id: 'all', label: t('artifacts.network.filterAll', 'All') },
    { id: 'content', label: t('artifacts.network.filterContent', 'Content') },
    { id: 'service', label: t('artifacts.network.filterServices', 'Services') },
    { id: 'artifact', label: t('artifacts.network.filterArtifacts', 'Artifacts') },
    { id: 'skill', label: t('artifacts.network.filterSkills', 'Skills') },
    { id: 'openai', label: 'OpenAI' },
    { id: 'claude', label: 'Claude' },
    { id: 'github', label: 'GitHub' },
    { id: 'web', label: t('artifacts.network.filterWeb', 'Web') }
  ]
  const subtypePills: readonly PublishSubtype[] =
    filter === 'content' ? CONTENT_SUBTYPES : filter === 'service' ? SERVICE_SUBTYPES : []

  if (!loading && allRows.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
        {error ? (
          <div className="mb-4 w-full max-w-sm" data-artifacts-my-offline="">
            {noticeBanner}
          </div>
        ) : null}
        <div className="flex size-10 items-center justify-center rounded-lg bg-surface-inner text-badge-neutral">
          <KnotportNetworkIcon className="size-5" />
        </div>
        <h2 className="mt-3 text-sm font-semibold text-foreground">
          {t('artifacts.network.emptyTitle', 'Nothing published yet')}
        </h2>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
          {t(
            'artifacts.network.emptyDescription',
            'Publish read-only content or a live service to Knotport Network, or save an OpenAI or Claude share link.'
          )}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" size="sm" onClick={onOpenPublish}>
            <Upload className="size-3.5" aria-hidden />
            {t('artifacts.network.publishAction', 'Publish to Knotport Network')}
          </Button>
          <Button type="button" variant="secondary-pill" size="sm" onClick={onOpenShareLink}>
            <Link2 className="size-3.5" aria-hidden />
            {t('artifacts.network.shareExternalAction', 'Share an OpenAI or Claude link')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          'flex shrink-0 flex-col gap-1.5 border-b border-border py-2',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('artifacts.network.searchMyPlaceholder', 'Filter my published…')}
              aria-label={t('artifacts.network.searchMyPlaceholder', 'Filter my published…')}
              density="compact"
              inset="leadingIcon"
              adornment="trailing"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('artifacts.network.clearSearch', 'Clear search')}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" aria-hidden />
              </button>
            ) : null}
          </div>

          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            data-my-published-filters=""
          >
            {filterPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                data-my-filter={pill.id}
                onClick={() => {
                  setFilter(pill.id)
                  setSubtypeFilter(null)
                }}
                aria-pressed={filter === pill.id}
                className={cn(
                  'h-6 rounded-md px-2 text-xs font-medium transition-colors',
                  filter === pill.id
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {subtypePills.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            data-my-subtype-filters=""
          >
            {subtypePills.map((subtype) => {
              const active = subtypeFilter === subtype
              return (
                <button
                  key={subtype}
                  type="button"
                  data-my-subtype-filter={subtype}
                  onClick={() => setSubtypeFilter((prev) => (prev === subtype ? null : subtype))}
                  aria-pressed={active}
                  className={cn(
                    'h-5 rounded-md px-2 text-2xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-foreground/10 text-foreground'
                      : 'text-badge-neutral hover:bg-accent/50 hover:text-foreground'
                  )}
                >
                  {getPublishSubtypeShortLabel(subtype, t)}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      {noticeBanner}
      <RailPageScroll className="flex-1 overflow-y-auto scrollbar-sleek">
        {leadingPane}
        {filteredRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-xs text-muted-foreground">
              {t('artifacts.network.noMatches', 'No published items match the current filter.')}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="mt-2"
              onClick={() => {
                setQuery('')
                setFilter('all')
                setSubtypeFilter(null)
              }}
            >
              {t('artifacts.network.clearFilters', 'Clear filters')}
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border" data-artifacts-my-list="">
            {filteredRows.map(renderRow)}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
