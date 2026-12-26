import { RailPageScroll } from '@/components/rail-page/RailPage'
import React, { useEffect, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import {
  DuotoneAlertTriangle,
  DuotoneHistory,
  DuotoneSearch
} from '@/components/icons/duotone-icons'
import { cn } from '@/lib/class-names'
import {
  LIST_TABLE_ROW_HIGHLIGHT_CLASS,
  LIST_TABLE_ROW_TITLE_CLASS,
  LIST_TABLE_SCROLL_EDGE_SENTINEL_CLASS,
  LIST_TABLE_SPAN_TRACKS_CLASS
} from '@/lib/list-interaction/list-table-layout'
import { useScrolledUnder } from '@/lib/list-interaction/use-scrolled-under'
import { useTranslate } from '@/i18n/use-translate'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { AutomationRunsDashboardEntry } from './automation-runs-dashboard-model'
import { getAutomationRunWorkspaceDisplay } from './automation-run-workspace-display'
import {
  AUTOMATION_RUNS_DASHBOARD_GRID_CLASS,
  AutomationRunIdentityCell,
  AutomationRunResultCell,
  AutomationRunSpendCell,
  AutomationRunTableHeaderCells,
  AutomationRunWorkspaceCell
} from './AutomationRunTableCells'
import { useRevealAutomationRun } from './use-reveal-automation-run'
import { automationRunFocusKey } from './automations-reveal-run'

const RUN_ROW_HEIGHT_PX = 48
const RUN_ROW_OVERSCAN = 10
const RUNS_VIEWPORT_INITIAL_RECT = { width: 1024, height: 600 }

export function AutomationRunsTable({
  entries,
  loading,
  hasMore,
  filtered = false,
  hasFilters = false,
  query = '',
  allFailed = false,
  onRetry,
  onClearSearch,
  onClearFilters,
  onLoadMore,
  onOpenRun,
  worktreeForRun
}: {
  entries: readonly AutomationRunsDashboardEntry[]
  loading: boolean
  hasMore: boolean
  filtered?: boolean
  hasFilters?: boolean
  query?: string
  allFailed?: boolean
  onRetry?: () => void
  onClearSearch?: () => void
  onClearFilters?: () => void
  onLoadMore: () => void
  onOpenRun: (entry: AutomationRunsDashboardEntry) => void
  /** The live workspace a run launched, if it still exists. */
  worktreeForRun: (entry: AutomationRunsDashboardEntry) => Worktree | null
}): React.JSX.Element {
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const loadMoreRequestedRef = useRef(false)
  const [sentinel, scrolledUnder] = useScrolledUnder()
  useEffect(() => {
    if (!loading) {
      loadMoreRequestedRef.current = false
    }
  }, [loading])
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => RUN_ROW_HEIGHT_PX,
    overscan: RUN_ROW_OVERSCAN,
    initialRect: RUNS_VIEWPORT_INITIAL_RECT,
    getItemKey: (index) => entries[index]?.key ?? index
  })
  useRevealAutomationRun(
    // Why: the same run id can appear under two hosts; the qualified key picks the right row.
    (runId, runKey) =>
      entries.findIndex((entry) =>
        runKey
          ? automationRunFocusKey(entry.row.key, entry.run.id) === runKey
          : entry.run.id === runId
      ),
    (index) => virtualizer.scrollToIndex(index, { align: 'auto' })
  )

  return (
    <div className="flex min-h-[15rem] flex-1 flex-col overflow-hidden">
      <RailPageScroll
        ref={scrollRef}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-auto"
        onScroll={(event) => {
          const { clientHeight, scrollHeight, scrollTop } = event.currentTarget
          const nearEnd = scrollHeight - scrollTop - clientHeight < RUN_ROW_HEIGHT_PX * 10
          if (hasMore && !loading && nearEnd && !loadMoreRequestedRef.current) {
            loadMoreRequestedRef.current = true
            onLoadMore()
          }
        }}
      >
        <div ref={sentinel} aria-hidden className={LIST_TABLE_SCROLL_EDGE_SENTINEL_CLASS} />
        <div
          data-scrolled-under={scrolledUnder ? '' : undefined}
          className={cn(
            AUTOMATION_RUNS_DASHBOARD_GRID_CLASS,
            'sticky top-0 z-10 h-8 shrink-0 items-center border-b border-transparent bg-background data-[scrolled-under]:border-border/50 rail-page-row-gutter text-xs font-medium text-muted-foreground'
          )}
        >
          <AutomationRunTableHeaderCells withAutomation />
        </div>
        {entries.length === 0 && allFailed ? (
          <EmptyState
            size="page"
            kind="failed"
            picture={<DuotoneAlertTriangle size={48} />}
            title={t('emptyState.automations.runsLoadFailed', 'Couldn’t load runs')}
            description={t(
              'emptyState.automations.runsLoadFailedDescription',
              'Nothing was lost; try again in a moment.'
            )}
            secondaryAction={
              onRetry
                ? {
                    label: t('emptyState.retry', 'Try again'),
                    retry: true,
                    busy: loading,
                    onClick: onRetry
                  }
                : undefined
            }
          />
        ) : loading && entries.length === 0 ? (
          <div
            className="flex flex-1 flex-col divide-y divide-border/40 px-(--rail-page-gutter)"
            role="status"
            aria-busy="true"
            aria-label={t(
              'auto.components.automations.AutomationRunsDashboard.loading',
              'Loading runs…'
            )}
          >
            {[
              { id: 'r1', width: 62 },
              { id: 'r2', width: 74 },
              { id: 'r3', width: 52 },
              { id: 'r4', width: 68 },
              { id: 'r5', width: 58 },
              { id: 'r6', width: 70 }
            ].map((row) => (
              <div
                key={row.id}
                className={cn(AUTOMATION_RUNS_DASHBOARD_GRID_CLASS, 'items-center py-3.5')}
              >
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-3.5" style={{ width: `${row.width}%` }} />
                <Skeleton shape="pill" className="h-5 w-16" />
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3.5 w-12" />
              </div>
            ))}
          </div>
        ) : entries.length === 0 && filtered ? (
          (() => {
            const hasQuery = Boolean(query)
            const searchOnly = hasQuery && !hasFilters
            const bothActive = hasQuery && hasFilters
            const clearAction = searchOnly
              ? (onClearSearch ?? onClearFilters)
                ? {
                    label: t('emptyState.clearSearch', 'Clear search'),
                    onClick: onClearSearch ?? onClearFilters!
                  }
                : undefined
              : onClearFilters
                ? {
                    label: bothActive
                      ? t('emptyState.clearSearchAndFilters', 'Clear search and filters')
                      : t('emptyState.clearFilters', 'Clear filters'),
                    onClick: onClearFilters
                  }
                : undefined
            return (
              <EmptyState
                size="page"
                kind="no-results"
                picture={<DuotoneSearch size={48} />}
                title={
                  query
                    ? t('emptyState.automations.runsNoMatchQuery', 'No runs match “{{query}}”', {
                        query
                      })
                    : t('emptyState.automations.runsNoMatchFilters', 'No runs match these filters')
                }
                description={
                  searchOnly
                    ? t(
                        'emptyState.automations.runsNoMatchSearchDescription',
                        'Clear the search to see every run.'
                      )
                    : bothActive
                      ? t(
                          'emptyState.automations.runsNoMatchBothDescription',
                          'Clear the search and filters to see every run.'
                        )
                      : t(
                          'emptyState.automations.runsNoMatchDescription',
                          'Clear the filters to see every run.'
                        )
                }
                secondaryAction={clearAction}
              />
            )
          })()
        ) : entries.length === 0 ? (
          <EmptyState
            size="page"
            kind="first-use"
            picture={<DuotoneHistory size={48} />}
            title={t('auto.components.automations.AutomationRunsDashboard.noRuns', 'No runs yet')}
            description={t(
              'auto.components.automations.AutomationRunsDashboard.emptyDescription',
              'Runs appear here after an automation is triggered.'
            )}
          />
        ) : (
          <div className="relative w-full shrink-0" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const entry = entries[virtualRow.index]
              if (!entry) {
                return null
              }
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  className={cn(
                    'absolute left-0 top-0 border-b border-border/50',
                    LIST_TABLE_SPAN_TRACKS_CLASS
                  )}
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  <button
                    type="button"
                    data-testid="automation-runs-row"
                    data-automation-run-id={entry.run.id}
                    data-automation-run-key={automationRunFocusKey(entry.row.key, entry.run.id)}
                    className={cn(
                      AUTOMATION_RUNS_DASHBOARD_GRID_CLASS,
                      'items-center rail-page-row-gutter py-2 text-left text-settings-detail transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      LIST_TABLE_ROW_HIGHLIGHT_CLASS
                    )}
                    onClick={() => onOpenRun(entry)}
                  >
                    <AutomationRunIdentityCell run={entry.run} />
                    <div
                      className={cn('min-w-0 truncate', LIST_TABLE_ROW_TITLE_CLASS)}
                      title={entry.row.automation.name}
                    >
                      {entry.row.automation.name}
                    </div>
                    <AutomationRunResultCell status={entry.run.status} />
                    <AutomationRunWorkspaceCell
                      display={getAutomationRunWorkspaceDisplay(
                        {
                          run: entry.run,
                          worktree: entry.run.workspaceId ? worktreeForRun(entry) : null
                        },
                        t
                      )}
                    />
                    <AutomationRunSpendCell
                      estimatedCostUsd={entry.run.estimatedCostUsd}
                      usageKnown={entry.run.usageKnown}
                    />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
