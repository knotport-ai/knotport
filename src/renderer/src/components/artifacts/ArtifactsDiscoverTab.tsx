// Discover: Knotport Network search with server-side filters and paging.
import { ArtifactsDiscoverSkeleton } from './ArtifactsPageSkeleton'
import { useEffect, useMemo, useState } from 'react'
import { Link2, Lock, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { SignedOutAccountGuide } from '@/components/knotport-profiles/signed-out/SignedOutAccountGuide'
import { Button } from '@/components/ui/button'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { formatKnotportNetworkError } from '../ucp/ucp-error-message'
import { ucpRpc } from '../ucp/ucp-rpc'
import {
  ArtifactsDiscoverFilters,
  DEFAULT_DISCOVER_FILTERS,
  type DiscoverFilterState
} from './ArtifactsDiscoverFilters'
import { ArtifactsDiscoverRow } from './ArtifactsDiscoverRow'
import { matchesDiscoverFilters } from './discover-search-params'
import { useDiscoverSearch, type DiscoverResources } from './use-discover-search'

type DiscoverSearchProps = {
  refreshSignal: number
  onOpenPublish: () => void
  onAskBot: (query: string) => void
  discoverResources?: DiscoverResources
  onLoadingChange?: (loading: boolean) => void
}

export type ArtifactsDiscoverTabProps = DiscoverSearchProps & {
  /** Who is signed in, or null for nobody. */
  accountIdentity: string | null
  onOpenShareLink: () => void
}

export function ArtifactsDiscoverTab({
  accountIdentity,
  onOpenShareLink,
  ...search
}: ArtifactsDiscoverTabProps): React.JSX.Element {
  // Signing out or into another account ends the search with everything it holds: words, rows, requests.
  return accountIdentity === null ? (
    <DiscoverSignInGate onOpenShareLink={onOpenShareLink} />
  ) : (
    <DiscoverSearch key={accountIdentity} {...search} />
  )
}

function DiscoverSignInGate({
  onOpenShareLink
}: {
  onOpenShareLink: () => void
}): React.JSX.Element {
  const t = useTranslate()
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
        <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={onOpenShareLink}>
          <Link2 className="size-3.5" aria-hidden />
          {t('artifacts.network.shareExternalAction', 'Share an OpenAI or Claude link')}
        </Button>
      </SignedOutAccountGuide>
    </div>
  )
}

function DiscoverSearch({
  refreshSignal,
  onOpenPublish,
  onAskBot,
  discoverResources = ucpRpc.discoverResources,
  onLoadingChange
}: DiscoverSearchProps): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filters, setFilters] = useState<DiscoverFilterState>(DEFAULT_DISCOVER_FILTERS)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const { answer, outdated, searching, loadingMore, search, loadMore } = useDiscoverSearch({
    query: debouncedQuery,
    filters,
    refreshSignal,
    discoverResources,
    onLoadingChange,
    onLoadMoreFailed: (error) => toast.error(formatKnotportNetworkError(error, 'discover', t))
  })

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  // A filter hides the rows outside it at once; what it adds comes with its own answer.
  const visibleItems = useMemo(
    () =>
      answer?.kind === 'results'
        ? answer.items.filter((item) => matchesDiscoverFilters(item, filters))
        : [],
    [answer, filters]
  )
  // Only the answer to this very search can say that nothing matches it.
  const nothingKnown =
    answer === null || (answer.kind === 'results' && outdated && visibleItems.length === 0)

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
        {nothingKnown ? (
          <ArtifactsDiscoverSkeleton />
        ) : answer.kind === 'failed' ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-xs text-muted-foreground">
              {formatKnotportNetworkError(answer.error, 'discover', t)}
            </p>
            <Button
              type="button"
              variant="secondary-pill"
              size="xs"
              className="mt-2.5"
              busy={searching}
              onClick={() => void search()}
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
            <div
              className="divide-y divide-border"
              aria-busy={searching || undefined}
              data-artifacts-discover-list=""
            >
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
            {answer.hasMore ? (
              <div className="flex justify-center py-3">
                <Button
                  type="button"
                  variant="secondary-pill"
                  size="xs"
                  busy={loadingMore}
                  // A new search is about to replace this list.
                  disabled={searching}
                  data-artifacts-discover-more=""
                  onClick={() => void loadMore()}
                >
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
