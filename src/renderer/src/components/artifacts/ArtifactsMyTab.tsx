import { useMemo, useState } from 'react'
import { Link2, Search, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RAIL_PAGE_GUTTER_X, RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  CONTENT_SUBTYPES,
  resolvePublishTaxonomy,
  SERVICE_SUBTYPES,
  type PublishCategory,
  type PublishSubtype
} from '../../../../shared/ucp/publish-taxonomy'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import { getPublishSubtypeShortLabel } from '../ucp/ucp-format'
import {
  getExternalProviderLabel,
  type ExternalArtifactLink,
  type ExternalArtifactLinkProvider
} from './external-artifact-links'
import { ArtifactsExternalLinkRow, ArtifactsNetworkResourceRow } from './ArtifactsMyRows'

type MyFilterKind = 'all' | PublishCategory | ExternalArtifactLinkProvider

type UnifiedRow =
  | { kind: 'resource'; sortMs: number; resource: NetworkResource }
  | { kind: 'external'; sortMs: number; link: ExternalArtifactLink }

export type ArtifactsMyTabProps = {
  resources: readonly NetworkResource[]
  externalLinks: readonly ExternalArtifactLink[]
  signedIn: boolean
  loading: boolean
  busyResourceId: string | null
  onOpenPublish: () => void
  onOpenShareLink: () => void
  onInspectResource?: (resource: NetworkResource) => void
  onEditResource: (resource: NetworkResource) => void
  onUnpublishResource: (resource: NetworkResource) => void
  onRemoveExternalLink: (id: string) => void
}

export function ArtifactsMyTab({
  resources,
  externalLinks,
  signedIn,
  loading,
  busyResourceId,
  onOpenPublish,
  onOpenShareLink,
  onInspectResource,
  onEditResource,
  onUnpublishResource,
  onRemoveExternalLink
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

  const allRows = useMemo<UnifiedRow[]>(() => {
    const mappedResources: UnifiedRow[] = resources.map((resource) => ({
      kind: 'resource',
      sortMs:
        Date.parse(resource.updated_at ?? resource.published_at ?? resource.created_at ?? '') || 0,
      resource
    }))
    const mappedExternal: UnifiedRow[] = externalLinks.map((link) => ({
      kind: 'external',
      sortMs: Date.parse(link.createdAt) || 0,
      link
    }))
    return [...mappedResources, ...mappedExternal].sort((a, b) => b.sortMs - a.sortMs)
  }, [resources, externalLinks])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allRows.filter((row) => {
      if (filter === 'content' || filter === 'service') {
        if (row.kind !== 'resource') {
          return false
        }
        const taxonomy = resolvePublishTaxonomy(row.resource)
        if (taxonomy.category !== filter) {
          return false
        }
        if (subtypeFilter && taxonomy.subtype !== subtypeFilter) {
          return false
        }
      } else if (filter !== 'all') {
        if (row.kind !== 'external' || row.link.provider !== filter) {
          return false
        }
      }
      if (!q) {
        return true
      }
      if (row.kind === 'resource') {
        const r = row.resource
        return (
          r.title.toLowerCase().includes(q) ||
          r.summary.toLowerCase().includes(q) ||
          r.resource_slug.toLowerCase().includes(q) ||
          (r.canonical_uri?.toLowerCase().includes(q) ?? false) ||
          (r.custom_domain?.toLowerCase().includes(q) ?? false)
        )
      }
      const l = row.link
      return (
        l.title.toLowerCase().includes(q) ||
        l.url.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        getExternalProviderLabel(l.provider).toLowerCase().includes(q)
      )
    })
  }, [allRows, filter, query, subtypeFilter])

  const filterPills: { id: MyFilterKind; label: string }[] = [
    { id: 'all', label: t('artifacts.network.filterAll', 'All') },
    { id: 'content', label: t('artifacts.network.filterContent', 'Content') },
    { id: 'service', label: t('artifacts.network.filterServices', 'Services') },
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
        <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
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
          <Button type="button" variant="outline" size="sm" onClick={onOpenShareLink}>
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
                    'h-5 rounded-md border px-2 text-2xs font-medium transition-colors',
                    active
                      ? 'border-foreground/30 bg-accent text-foreground'
                      : 'border-border/70 text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  )}
                >
                  {getPublishSubtypeShortLabel(subtype, t)}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      <RailPageScroll className="flex-1 overflow-y-auto scrollbar-sleek">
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
            {filteredRows.map((row) =>
              row.kind === 'resource' ? (
                <ArtifactsNetworkResourceRow
                  key={`res:${row.resource.resource_id}`}
                  resource={row.resource}
                  signedIn={signedIn}
                  busy={busyResourceId === row.resource.resource_id}
                  copied={copiedId === `res:${row.resource.resource_id}`}
                  onInspect={onInspectResource}
                  onCopy={(uri) => copyText(`res:${row.resource.resource_id}`, uri)}
                  onEdit={onEditResource}
                  onUnpublish={onUnpublishResource}
                />
              ) : (
                <ArtifactsExternalLinkRow
                  key={`ext:${row.link.id}`}
                  link={row.link}
                  copied={copiedId === `ext:${row.link.id}`}
                  onCopy={(url) => copyText(`ext:${row.link.id}`, url)}
                  onRemove={onRemoveExternalLink}
                />
              )
            )}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
