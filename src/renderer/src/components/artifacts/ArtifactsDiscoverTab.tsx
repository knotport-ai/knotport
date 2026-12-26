// Discover: Knotport Network search with server-side filters and paging.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link2, Loader2, Lock, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { SignedOutAccountGuide } from '@/components/knotport-profiles/signed-out/SignedOutAccountGuide'
import { Button } from '@/components/ui/button'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { riskTierWithin } from '../../../../shared/network/artifact-risk'
import { resolvePublishTaxonomy } from '../../../../shared/ucp/publish-taxonomy'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { formatKnotportNetworkError } from '../ucp/ucp-error-message'
import { ucpRpc, type UcpDiscoverRpcParams } from '../ucp/ucp-rpc'
import {
  ArtifactsDiscoverFilters,
  DEFAULT_DISCOVER_FILTERS,
  type DiscoverFilterState
} from './ArtifactsDiscoverFilters'
import { ArtifactsDiscoverRow } from './ArtifactsDiscoverRow'

export const DISCOVER_PAGE_SIZE = 30

/** The search params for one page; a subtype is a taxonomy tag, which the server matches exactly. */
export function buildDiscoverParams(
  query: string,
  filters: DiscoverFilterState,
  offset: number
): UcpDiscoverRpcParams {
  return {
    limit: DISCOVER_PAGE_SIZE,
    offset,
    ...(query ? { q: query } : {}),
    ...(filters.category !== 'all' ? { category: filters.category } : {}),
    ...(filters.subtype ? { tag: `kp:type:${filters.subtype}` } : {}),
    ...(filters.capability ? { capability: filters.capability } : {}),
    ...(filters.scope !== 'public' ? { scope: filters.scope } : {}),
    ...(filters.onlineOnly ? { onlineOnly: true } : {}),
    ...(filters.artifactKind ? { artifactKind: filters.artifactKind } : {}),
    ...(filters.transport ? { transport: filters.transport } : {}),
    ...(filters.maxRisk ? { maxRiskTier: filters.maxRisk } : {})
  }
}

/** The same filters applied to what came back, so a host that ignores one never shows rows outside it. */
export function matchesDiscoverFilters(item: DiscoveryItem, filters: DiscoverFilterState): boolean {
  const taxonomy = resolvePublishTaxonomy(item)
  return (
    (filters.category === 'all' || taxonomy.category === filters.category) &&
    (!filters.subtype || taxonomy.subtype === filters.subtype) &&
    (!filters.capability || (item.capabilities ?? []).includes(filters.capability)) &&
    (!filters.artifactKind || (item.artifact_kinds ?? []).includes(filters.artifactKind)) &&
    (!filters.transport || (item.interface_transports ?? []).includes(filters.transport)) &&
    (!filters.maxRisk || riskTierWithin(item.risk_tier, filters.maxRisk))
  )
}

export type ArtifactsDiscoverTabProps = {
  signedIn: boolean
  refreshSignal: number
  onOpenShareLink: () => void
  onOpenPublish: () => void
  onAskBot: (query: string) => void
  discoverResources?: (params?: UcpDiscoverRpcParams) => Promise<DiscoveryItem[]>
  onLoadingChange?: (loading: boolean) => void
}

export function ArtifactsDiscoverTab({
  signedIn,
  refreshSignal,
  onOpenShareLink,
  onOpenPublish,
  onAskBot,
  discoverResources = ucpRpc.discoverResources,
  onLoadingChange
}: ArtifactsDiscoverTabProps): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filters, setFilters] = useState<DiscoverFilterState>(DEFAULT_DISCOVER_FILTERS)
  const [items, setItems] = useState<DiscoveryItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  // A slower earlier search must not overwrite the answer to a newer one.
  const requestSeq = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  const runDiscover = useCallback(
    async (q: string, active: DiscoverFilterState, offset: number) => {
      if (!signedIn) {
        return
      }
      const seq = ++requestSeq.current
      const first = offset === 0
      if (first) {
        setLoading(true)
        onLoadingChange?.(true)
        setError(null)
      } else {
        setLoadingMore(true)
      }
      try {
        const results = await discoverResources(buildDiscoverParams(q, active, offset))
        if (seq !== requestSeq.current) {
          return
        }
        const page = Array.isArray(results) ? results : []
        setItems((prev) => {
          if (first) {
            return page
          }
          const seen = new Set(prev.map((item) => item.resource_id))
          return [...prev, ...page.filter((item) => !seen.has(item.resource_id))]
        })
        setHasMore(page.length >= DISCOVER_PAGE_SIZE)
      } catch (err) {
        if (seq !== requestSeq.current) {
          return
        }
        if (first) {
          setError(formatKnotportNetworkError(err, 'discover', t))
        } else {
          toast.error(formatKnotportNetworkError(err, 'discover', t))
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false)
          setLoadingMore(false)
          if (first) {
            onLoadingChange?.(false)
          }
        }
      }
    },
    [discoverResources, onLoadingChange, signedIn, t]
  )

  useEffect(() => {
    if (!signedIn) {
      return
    }
    void runDiscover(debouncedQuery, filters, 0)
  }, [debouncedQuery, filters, refreshSignal, runDiscover, signedIn])

  const visibleItems = useMemo(
    () => items.filter((item) => matchesDiscoverFilters(item, filters)),
    [filters, items]
  )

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
        <div className="flex size-10 items-center justify-center rounded-lg bg-surface-inner text-badge-neutral">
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
        <SignedOutAccountGuide align="center" showMethods className="mt-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1"
            onClick={onOpenShareLink}
          >
            <Link2 className="size-3.5" aria-hidden />
            {t('artifacts.network.shareExternalAction', 'Share an OpenAI or Claude link')}
          </Button>
        </SignedOutAccountGuide>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ArtifactsDiscoverFilters
        query={query}
        onQueryChange={(next) => {
          setQuery(next)
          if (!next) {
            setDebouncedQuery('')
          }
        }}
        onSubmitQuery={() => setDebouncedQuery(query.trim())}
        filters={filters}
        onFiltersChange={setFilters}
      />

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
              variant="secondary-pill"
              size="xs"
              className="mt-2.5"
              onClick={() => void runDiscover(debouncedQuery, filters, 0)}
            >
              {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
            </Button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center px-6 py-12 text-center"
            data-artifacts-discover-empty=""
          >
            <KnotportNetworkIcon className="size-5 text-muted-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">
              {t('artifacts.discover.empty', 'No matching Knotport Network resources found.')}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Button type="button" variant="secondary-pill" size="xs" onClick={onOpenPublish}>
                <Upload className="size-3" aria-hidden />
                {t('artifacts.discover.publishSomething', 'Publish something')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onAskBot(debouncedQuery)}
              >
                <CopilotBotIcon className="size-3" aria-hidden />
                {t('artifacts.discover.askBot', 'Ask a Bot')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="divide-y divide-border" data-artifacts-discover-list="">
              {visibleItems.map((item) => (
                <ArtifactsDiscoverRow
                  key={item.resource_id}
                  item={item}
                  copied={copiedId === item.resource_id}
                  onCopy={copyUri}
                  activeCapability={filters.capability}
                  onSelectCapability={(capability) =>
                    setFilters((prev) => ({
                      ...prev,
                      capability: prev.capability === capability ? null : capability
                    }))
                  }
                />
              ))}
            </div>
            {hasMore ? (
              <div className="flex justify-center py-3">
                <Button
                  type="button"
                  variant="secondary-pill"
                  size="xs"
                  disabled={loadingMore}
                  data-artifacts-discover-more=""
                  onClick={() => void runDiscover(debouncedQuery, filters, items.length)}
                >
                  {loadingMore ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                  {t('artifacts.discover.loadMore', 'Load more')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </RailPageScroll>
    </div>
  )
}
