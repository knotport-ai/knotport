import React from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { TasksGitHubWireframe } from '@/components/ui/EmptyStateWireframes'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneSearch } from '@/components/icons/duotone-icons'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  getTaskPresetQuery,
  TASK_VIEW_PRESET_IDS
} from '../../../../../../shared/work-items/task-preset-query'
import { parseTaskQuery, serializeTaskQuery } from '../../../../../../shared/work-items/task-query'
import {
  GITHUB_TASK_STICKY_ID_CELL_CLASS,
  GITHUB_TASK_STICKY_TITLE_CELL_CLASS
} from '../../task-page-source-context'

const NORMALIZED_PRESET_QUERIES: ReadonlySet<string> = new Set(
  TASK_VIEW_PRESET_IDS.map((id) => serializeTaskQuery(parseTaskQuery(getTaskPresetQuery(id))))
)

export function isGitHubTaskPresetQuery(query: string): boolean {
  const trimmed = query.trim()
  if (trimmed.length === 0) {
    return true
  }
  const normalized = serializeTaskQuery(parseTaskQuery(trimmed))
  return NORMALIZED_PRESET_QUERIES.has(normalized)
}

export function TaskPageGitHubSkeleton({
  githubTaskGridClass,
  showPRManagementColumns
}: {
  githubTaskGridClass: string
  showPRManagementColumns: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className="divide-y divide-border/40"
      role="status"
      aria-busy="true"
      aria-label={t('emptyState.github.loadingWork', 'Loading GitHub work')}
    >
      {Array.from({ length: 12 }).map((_, i) => (
        <div
          key={i}
          className={cn('grid min-h-12 gap-3 rail-page-row-gutter py-2.5', githubTaskGridClass)}
        >
          <div className={cn(GITHUB_TASK_STICKY_ID_CELL_CLASS, 'gap-1.5')}>
            <Skeleton className="size-4" />
            <Skeleton shape="control" className="h-6 w-14" />
          </div>
          <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="mt-1.5 h-3 w-2/5" />
          </div>
          {!showPRManagementColumns ? (
            <div className="flex items-center">
              <Skeleton className="h-3 w-24" />
            </div>
          ) : null}
          {showPRManagementColumns ? (
            <>
              <div className="flex items-center">
                <Skeleton shape="pill" className="h-5 w-20" />
              </div>
              <div className="flex items-center">
                <Skeleton shape="pill" className="h-5 w-20" />
              </div>
              <div className="flex items-center">
                <Skeleton shape="pill" className="h-5 w-20" />
              </div>
            </>
          ) : (
            <div className="flex items-center">
              <Skeleton shape="pill" className="h-5 w-14" />
            </div>
          )}
          <div className="flex items-center justify-end">
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="flex items-center justify-start lg:justify-end">
            <Skeleton shape="control" className="h-7 w-16" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function TaskPageGitHubEmptyState({
  selectedRepoCount,
  githubEmptyState,
  appliedTaskSearch,
  onResetSearch
}: {
  selectedRepoCount: number
  githubEmptyState: { title: string; description: string }
  appliedTaskSearch: string
  onResetSearch: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (selectedRepoCount === 0) {
    return (
      <EmptyState
        size="page"
        kind="first-use"
        picture={<TasksGitHubWireframe />}
        title={githubEmptyState.title}
        description={githubEmptyState.description}
      />
    )
  }

  const trimmedSearch = appliedTaskSearch.trim()
  if (isGitHubTaskPresetQuery(trimmedSearch)) {
    return (
      <EmptyState
        size="page"
        kind="first-use"
        picture={<TasksGitHubWireframe />}
        title={t('emptyState.github.workEmpty', 'No GitHub work yet')}
        description={t(
          'emptyState.github.workEmptyDescription',
          'Issues and pull requests from your selected projects will appear here.'
        )}
      />
    )
  }

  const parsed = parseTaskQuery(trimmedSearch)
  const hasFreeText = parsed.freeText.trim().length > 0
  const hasFilterQualifiers =
    parsed.labels.length > 0 ||
    parsed.authors.length > 0 ||
    parsed.assignee !== null ||
    parsed.reviewRequested !== null ||
    parsed.reviewedBy !== null ||
    parsed.draft ||
    (parsed.state !== null && parsed.state !== 'open')

  if (hasFilterQualifiers && !hasFreeText) {
    return (
      <EmptyState
        size="page"
        kind="no-results"
        picture={<DuotoneSearch size={48} />}
        title={t('emptyState.github.workNoMatchFilters', 'No GitHub work matches these filters')}
        description={t(
          'emptyState.github.workNoMatchFiltersDescription',
          'Clear the filters to see open work.'
        )}
        secondaryAction={{
          label: t('emptyState.clearFilters', 'Clear filters'),
          onClick: onResetSearch
        }}
      />
    )
  }

  return (
    <EmptyState
      size="page"
      kind="no-results"
      picture={<DuotoneSearch size={48} />}
      title={t('emptyState.github.workNoMatch', 'No GitHub work matches “{{query}}”', {
        query: trimmedSearch
      })}
      description={t('emptyState.github.workNoMatchDescription', 'Change the query or clear it.')}
      secondaryAction={{
        label: hasFilterQualifiers
          ? t('emptyState.clearSearchAndFilters', 'Clear search and filters')
          : t('emptyState.clearSearch', 'Clear search'),
        onClick: onResetSearch
      }}
    />
  )
}
