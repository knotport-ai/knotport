import React from 'react'
import { ArrowUp, RefreshCw, Settings2, type LucideIcon } from 'lucide-react'
import { DuotoneGitBranch } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'

export type BranchCompareStatusHeadSnapshot = {
  baseRef: string
  statusHead: string | null
  worktreeId: string
}

export type BranchCompareRemoteStatusSnapshot = {
  ahead: number | null
  baseRef: string
  behind: number | null
  hasUpstream: boolean | null
  upstreamName: string | null
  worktreeId: string
}

export function shouldRefreshBranchCompareForStatusHead(
  previous: BranchCompareStatusHeadSnapshot | null,
  current: BranchCompareStatusHeadSnapshot
): boolean {
  // A first status load is not a HEAD move; the visible-entry compare already read HEAD.
  return (
    current.statusHead !== null &&
    previous !== null &&
    previous.statusHead !== null &&
    previous.worktreeId === current.worktreeId &&
    previous.baseRef === current.baseRef &&
    previous.statusHead !== current.statusHead
  )
}

export function shouldRefreshBranchCompareForRemoteStatus(
  previous: BranchCompareRemoteStatusSnapshot | null,
  current: BranchCompareRemoteStatusSnapshot
): boolean {
  // A first upstream load is not a push.
  return (
    previous !== null &&
    previous.hasUpstream !== null &&
    previous.worktreeId === current.worktreeId &&
    previous.baseRef === current.baseRef &&
    (previous.hasUpstream !== current.hasUpstream ||
      previous.upstreamName !== current.upstreamName ||
      previous.ahead !== current.ahead ||
      previous.behind !== current.behind)
  )
}

export function shouldShowCompareSummary(summary: GitBranchCompareSummary | null): boolean {
  if (!summary || summary.status === 'loading') {
    return true
  }
  if (summary.status !== 'ready') {
    return true
  }
  return typeof summary.commitsAhead === 'number' && summary.commitsAhead > 0
}

export function CompareSummary({
  summary,
  onChangeBaseRef,
  onRetry
}: {
  summary: GitBranchCompareSummary | null
  onChangeBaseRef: () => void
  onRetry: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!summary || summary.status === 'loading') {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <RefreshCw className="size-3.5 animate-spin" />
        <span>
          {t(
            'auto.components.right.sidebar.SourceControl.comparingAgainstRef',
            'Comparing against {{ref}}',
            {
              ref: summary?.baseRef ?? '…'
            }
          )}
        </span>
      </div>
    )
  }

  if (summary.status !== 'ready') {
    const failure = describeLoadFailure(summary.errorMessage ?? null, summary.baseRef, t, {
      title: t('emptyState.rightSidebar.compareFailed', 'Couldn’t compare with {{ref}}', {
        ref: summary.baseRef
      }),
      preserveTitle: true
    })
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <EmptyState
            size="row"
            kind={failure.kind}
            title={failure.title}
            details={failure.details}
            primaryAction={{ retry: true, onClick: onRetry }}
            className="min-h-7"
          />
        </div>
        <CompareSummaryToolbarButton
          icon={Settings2}
          label={t('auto.components.right.sidebar.SourceControl.493f963029', 'Change base ref')}
          onClick={onChangeBaseRef}
        />
      </div>
    )
  }

  const commitsAhead = summary.commitsAhead
  const showCommitsAhead = typeof commitsAhead === 'number' && commitsAhead > 0
  const commitsAheadTitle = !showCommitsAhead
    ? undefined
    : t(
        'auto.components.right.sidebar.source.control.compare.summary.commitsAhead',
        '{{count}} commits ahead of {{ref}}',
        {
          count: commitsAhead,
          ref: summary.baseRef,
          defaultValue_one: '{{count}} commit ahead of {{ref}}'
        }
      )

  if (!showCommitsAhead) {
    return null
  }

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1" title={commitsAheadTitle}>
        <ArrowUp className="size-3" />
        <span>
          {t('auto.components.right.sidebar.SourceControl.commitsAheadShort', '{{count}} ahead', {
            count: commitsAhead,
            defaultValue_one: '{{count}} ahead'
          })}
        </span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <CompareSummaryToolbarButton
          icon={Settings2}
          label={t('auto.components.right.sidebar.SourceControl.493f963029', 'Change base ref')}
          onClick={onChangeBaseRef}
        />
        <CompareSummaryToolbarButton
          icon={RefreshCw}
          label={t(
            'auto.components.right.sidebar.SourceControl.ed34038d0d',
            'Refresh branch compare'
          )}
          onClick={onRetry}
        />
      </div>
    </div>
  )
}

export function CompareSummaryToolbarButton({
  icon: Icon,
  label,
  onClick
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          aria-label={label}
          onClick={onClick}
        >
          <Icon className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function CompareUnavailable({
  summary,
  onChangeBaseRef,
  onRetry
}: {
  summary: GitBranchCompareSummary
  onChangeBaseRef: () => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const changeBaseAction = {
    label: t('auto.components.right.sidebar.SourceControl.476b77745b', 'Change Base Ref'),
    onClick: onChangeBaseRef
  }

  if (summary.status === 'no-merge-base') {
    return (
      <div className="m-3">
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneGitBranch size={22} />}
          title={t(
            'emptyState.rightSidebar.compareNoMergeBase',
            'No common history with {{ref}}',
            { ref: summary.baseRef }
          )}
          description={t(
            'emptyState.rightSidebar.compareNoMergeBaseDescription',
            'Pick a base branch that shares history with this branch.'
          )}
          primaryAction={changeBaseAction}
        />
      </div>
    )
  }

  if (summary.status === 'invalid-base') {
    return (
      <div className="m-3">
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneGitBranch size={22} />}
          title={t(
            'emptyState.rightSidebar.compareInvalidBase',
            'Base ref {{ref}} wasn’t found',
            { ref: summary.baseRef }
          )}
          description={t(
            'emptyState.rightSidebar.compareInvalidBaseDescription',
            'Choose another base ref to compare against.'
          )}
          primaryAction={changeBaseAction}
        />
      </div>
    )
  }

  if (summary.status === 'unborn-head') {
    return (
      <div className="m-3">
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneGitBranch size={22} />}
          title={t(
            'emptyState.rightSidebar.compareUnbornHead',
            'No commits on this branch yet'
          )}
          description={t(
            'emptyState.rightSidebar.compareUnbornHeadDescription',
            'Make a first commit to compare changes against {{ref}}.',
            { ref: summary.baseRef }
          )}
          primaryAction={{ retry: true, onClick: onRetry }}
        />
      </div>
    )
  }

  const failure = describeLoadFailure(summary.errorMessage ?? null, summary.baseRef, t, {
    title: t('emptyState.rightSidebar.compareFailed', 'Couldn’t compare with {{ref}}', {
      ref: summary.baseRef
    }),
    preserveTitle: true
  })

  return (
    <div className="m-3">
      <EmptyState
        size="card"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{ retry: true, onClick: onRetry }}
        secondaryAction={{ ...changeBaseAction, tone: 'ghost' }}
      />
    </div>
  )
}
