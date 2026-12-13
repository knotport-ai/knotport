import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link2, Loader2, Lock, Search, X } from 'lucide-react'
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
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { formatKnotportNetworkError } from '../ucp/ucp-error-message'
import { getPublishSubtypeShortLabel } from '../ucp/ucp-format'
import { ucpRpc, type UcpDiscoverRpcParams } from '../ucp/ucp-rpc'
import { ArtifactsDiscoverRow } from './ArtifactsDiscoverRow'

type DiscoverCategoryFilter = 'all' | PublishCategory

export type ArtifactsDiscoverTabProps = {
  signedIn: boolean
  refreshSignal: number
  onOpenAccountSettings: () => void
  onOpenShareLink: () => void
  discoverResources?: (params?: UcpDiscoverRpcParams) => Promise<DiscoveryItem[]>
  onLoadingChange?: (loading: boolean) => void
}

export function ArtifactsDiscoverTab({
  signedIn,
  refreshSignal,
  onOpenAccountSettings,
  onOpenShareLink,
  discoverResources = ucpRpc.discoverResources,
  onLoadingChange
}: ArtifactsDiscoverTabProps): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<DiscoverCategoryFilter>('all')
  const [subtypeFilter, setSubtypeFilter] = useState<PublishSubtype | null>(null)
  const [items, setItems] = useState<DiscoveryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  const runDiscover = useCallback(
    async (q: string) => {
      if (!signedIn) {
        return
      }
      setLoading(true)
      onLoadingChange?.(true)
      setError(null)
      try {
        const params: UcpDiscoverRpcParams = {
          limit: 30,
          ...(q ? { q } : {})
        }
        const results = await discoverResources(params)
        setItems(Array.isArray(results) ? results : [])
      } catch (err) {
        setError(formatKnotportNetworkError(err, 'discover', t))
      } finally {
        setLoading(false)
        onLoadingChange?.(false)
      }
    },
    [discoverResources, onLoadingChange, signedIn, t]
  )

  useEffect(() => {
    if (!signedIn) {
      return
    }
    void runDiscover(debouncedQuery)
  }, [debouncedQuery, refreshSignal, runDiscover, signedIn])

  const filteredItems = useMemo(() => {
    if (categoryFilter === 'all' && !subtypeFilter) {
      return items
    }
    return items.filter((item) => {
      const taxonomy = resolvePublishTaxonomy(item)
      if (categoryFilter !== 'all' && taxonomy.category !== categoryFilter) {
        return false
      }
      if (subtypeFilter && taxonomy.subtype !== subtypeFilter) {
        return false
      }
      return true
    })
  }, [categoryFilter, items, subtypeFilter])

  const copyUri = (id: string, uri: string): void => {
    const write = window.api?.ui?.writeClipboardText
      ? window.api.ui.writeClipboardText(uri)
      : navigator.clipboard?.writeText(uri)
    void Promise.resolve(write)
      .then(() => {
        setCopiedId(id)
        setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1_500)
        toast.success(t('artifacts.network.copied', 'Link copied'))
      })
      .catch(() => {
        toast.error(t('artifacts.network.copyFailed', 'Could not copy link'))
      })
  }

  if (!signedIn) {
    return (
      <div
        data-artifacts-discover-gate=""
        className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"
      >
        <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
          <Lock className="size-5" aria-hidden />
        </div>
        <h2 className="mt-3 text-sm font-semibold text-foreground">
          {t('artifacts.discover.gateTitle', 'Sign in to browse Knotport Network')}
        </h2>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
          {t(
            'artifacts.discover.gateDescription',
            'Discovering and searching shared content, stores, bookings, APIs, and skills on the Knotport Network requires a Knotport account.'
          )}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" size="sm" onClick={onOpenAccountSettings}>
            {t('auto.components.artifacts.ArtifactsPage.signIn', 'Sign in to Knotport')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onOpenShareLink}>
            <Link2 className="size-3.5" aria-hidden />
            {t('artifacts.network.shareExternalAction', 'Share an OpenAI or Claude link')}
          </Button>
        </div>
      </div>
    )
  }

  const categoryPills: { id: DiscoverCategoryFilter; label: string }[] = [
    { id: 'all', label: t('artifacts.network.filterAll', 'All') },
    { id: 'content', label: t('artifacts.network.filterContent', 'Content') },
    { id: 'service', label: t('artifacts.network.filterServices', 'Services') }
  ]
  const subtypePills: readonly PublishSubtype[] =
    categoryFilter === 'content'
      ? CONTENT_SUBTYPES
      : categoryFilter === 'service'
        ? SERVICE_SUBTYPES
        : []

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          'flex shrink-0 flex-col gap-1.5 border-b border-border py-2',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1 sm:max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setDebouncedQuery(query.trim())
                }
              }}
              placeholder={t(
                'artifacts.discover.searchPlaceholder',
                'Search by title, tag, or custom domain…'
              )}
              aria-label={t(
                'artifacts.discover.searchPlaceholder',
                'Search by title, tag, or custom domain…'
              )}
              density="compact"
              inset="leadingIcon"
              adornment="trailing"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setDebouncedQuery('')
                }}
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
            data-discover-category-filters=""
          >
            {categoryPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                data-discover-filter={pill.id}
                onClick={() => {
                  setCategoryFilter(pill.id)
                  setSubtypeFilter(null)
                }}
                aria-pressed={categoryFilter === pill.id}
                className={cn(
                  'h-6 rounded-md px-2 text-xs font-medium transition-colors',
                  categoryFilter === pill.id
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
            data-discover-subtype-filters=""
          >
            {subtypePills.map((subtype) => {
              const active = subtypeFilter === subtype
              return (
                <button
                  key={subtype}
                  type="button"
                  data-discover-subtype-filter={subtype}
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
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span>{t('artifacts.discover.loading', 'Searching Knotport Network…')}</span>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-xs text-muted-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="mt-2.5"
              onClick={() => void runDiscover(debouncedQuery)}
            >
              {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
            </Button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <KnotportNetworkIcon className="size-5 text-muted-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">
              {t('artifacts.discover.empty', 'No matching Knotport Network resources found.')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border" data-artifacts-discover-list="">
            {filteredItems.map((item) => (
              <ArtifactsDiscoverRow
                key={item.resource_id}
                item={item}
                copied={copiedId === item.resource_id}
                onCopy={copyUri}
              />
            ))}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
