import { Link2, Upload } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { NetworkPublishedWireframe } from '@/components/ui/EmptyStateWireframes'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneAlertTriangle, DuotoneSearch } from '@/components/icons/duotone-icons'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function ArtifactsMyTabSkeleton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      role="status"
      aria-busy="true"
      aria-label={t('emptyState.network.loadingPublished', 'Loading published items')}
    >
      <div
        className={cn(
          'flex shrink-0 items-center gap-2 border-b border-border py-2',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <Skeleton shape="control" className="h-7 w-64" />
        <div className="flex items-center gap-1.5">
          {[
            { id: 'c1', width: 32 },
            { id: 'c2', width: 54 },
            { id: 'c3', width: 56 },
            { id: 'c4', width: 54 },
            { id: 'c5', width: 42 }
          ].map((chip) => (
            <Skeleton key={chip.id} shape="control" className="h-6" style={{ width: chip.width }} />
          ))}
        </div>
      </div>
      <div className={cn('flex flex-1 flex-col divide-y divide-border/50', RAIL_PAGE_GUTTER_X)}>
        {[
          { id: 'r1', width: 68 },
          { id: 'r2', width: 54 },
          { id: 'r3', width: 76 },
          { id: 'r4', width: 62 },
          { id: 'r5', width: 70 },
          { id: 'r6', width: 48 },
          { id: 'r7', width: 60 }
        ].map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-4 py-3.5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Skeleton shape="panel" className="size-8 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5" style={{ width: `${row.width}%` }} />
                <Skeleton className="h-3 w-2/5" />
              </div>
            </div>
            <Skeleton shape="pill" className="h-5 w-16 shrink-0" />
            <Skeleton className="h-3 w-14 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function ArtifactsMyTabEmpty({
  error,
  onRetry,
  onOpenPublish,
  onOpenShareLink
}: {
  error: string | null
  onRetry?: () => void
  onOpenPublish: () => void
  onOpenShareLink: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (error) {
    return (
      <div
        className="flex min-h-0 flex-1 flex-col"
        data-artifacts-my-error=""
        data-artifacts-my-offline=""
      >
        <EmptyState
          size="page"
          kind="failed"
          picture={<DuotoneAlertTriangle size={48} />}
          title={t('emptyState.network.publishedLoadFailed', 'Couldn’t load your published items')}
          description={t(
            'emptyState.network.publishedLoadFailedDescription',
            'Nothing was lost; check your connection and try again.'
          )}
          secondaryAction={
            onRetry
              ? {
                  label: t('emptyState.retry', 'Try again'),
                  retry: true,
                  onClick: onRetry
                }
              : undefined
          }
          details={error}
        />
      </div>
    )
  }

  return (
    <EmptyState
      size="page"
      kind="first-use"
      picture={<NetworkPublishedWireframe />}
      title={t('artifacts.network.emptyTitle', 'Nothing published yet')}
      description={t(
        'artifacts.network.emptyDescription',
        'Publish read-only content or a live service to Knotport Network, or save an OpenAI or Claude share link.'
      )}
      primaryAction={{
        label: t('artifacts.network.publishAction', 'Publish to Knotport Network'),
        icon: <Upload className="size-3.5" aria-hidden />,
        onClick: onOpenPublish
      }}
      secondaryAction={{
        label: t('artifacts.network.shareExternalAction', 'Share an OpenAI or Claude link'),
        icon: <Link2 className="size-3.5" aria-hidden />,
        onClick: onOpenShareLink
      }}
    />
  )
}

export function ArtifactsMyTabNoMatch({
  query,
  hasFilters,
  onClearSearch,
  onClearAll
}: {
  query: string
  hasFilters: boolean
  onClearSearch: () => void
  onClearAll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const trimmedQuery = query.trim()
  const hasQuery = Boolean(trimmedQuery)
  const searchOnly = hasQuery && !hasFilters
  const bothActive = hasQuery && hasFilters

  return (
    <EmptyState
      size="page"
      kind="no-results"
      picture={<DuotoneSearch size={48} />}
      title={
        trimmedQuery
          ? t('emptyState.network.noMatchQuery', 'No published items match “{{query}}”', {
              query: trimmedQuery
            })
          : t('emptyState.network.noMatchFilters', 'No published items match these filters')
      }
      description={
        searchOnly
          ? t(
              'emptyState.network.noMatchSearchDescription',
              'Clear the search to see everything you published.'
            )
          : bothActive
            ? t(
                'emptyState.network.noMatchBothDescription',
                'Clear the search and filters to see everything you published.'
              )
            : t(
                'emptyState.network.noMatchDescription',
                'Clear the filters to see everything you published.'
              )
      }
      secondaryAction={
        searchOnly
          ? {
              label: t('artifacts.network.clearSearch', 'Clear search'),
              onClick: onClearSearch
            }
          : {
              label: bothActive
                ? t('emptyState.clearSearchAndFilters', 'Clear search and filters')
                : t('artifacts.network.clearFilters', 'Clear filters'),
              onClick: onClearAll
            }
      }
    />
  )
}
