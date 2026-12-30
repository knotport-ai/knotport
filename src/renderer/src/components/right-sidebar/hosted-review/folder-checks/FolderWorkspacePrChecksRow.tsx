import { getStateLabel } from '@/components/github/work-item-state-presentation'
import { StatusBadge } from '@/components/ui/status-badge'
import { getReviewStateTone } from '@/components/github/review-state-presentation'
import { ChevronRight, ExternalLink, GitMerge } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { SpinnerFrame } from '@/components/ui/LoadingSpinner'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PRCheckDetail,
  PRCheckRunDetails
} from '../../../../../../shared/github/checks/check-types'
import {
  CHECK_COLOR,
  CHECK_ICON,
  PullRequestIcon
} from '../../checks-panel/presentation/check-presentation'
import { ChecksList } from '../../checks-panel/presentation/checks-list'
import type { ParentPrChecksRow } from './parent-pr-checks-row-types'

type FolderWorkspacePrChecksRowProps = {
  row: ParentPrChecksRow
  expanded: boolean
  onToggle: () => void
  onLoadCheckDetails: (check: PRCheckDetail) => Promise<PRCheckRunDetails | null>
}

export function FolderWorkspacePrChecksRow({
  row,
  expanded,
  onToggle,
  onLoadCheckDetails
}: FolderWorkspacePrChecksRowProps): React.JSX.Element {
  const t = useTranslate()
  const ReviewIcon = row.provider === 'gitlab' ? GitMerge : PullRequestIcon
  const StatusIcon = CHECK_ICON[row.checkTone] ?? CHECK_ICON.neutral
  const showStatusIcon = row.checkTone !== 'neutral'
  const animateStatusIcon = row.checkTone === 'pending'
  const reviewProviderLabel = row.provider === 'gitlab' ? 'MR' : 'PR'
  const toggleDetailsLabel = expanded
    ? t(
        'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.hideDetails',
        'Hide {{value0}} PR check details',
        { value0: row.worktree.displayName }
      )
    : t(
        'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.showDetails',
        'Show {{value0}} PR check details',
        { value0: row.worktree.displayName }
      )
  const openExternalLabel = t(
    'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.openReviewExternally',
    'Open {{value0}} externally',
    { value0: reviewProviderLabel }
  )
  return (
    <div
      className={cn(
        'group rounded-md',
        expanded ? 'bg-surface-raised shadow-surface-raised' : 'hover:bg-accent'
      )}
    >
      <div
        role="button"
        tabIndex={0}
        className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') {
            return
          }
          event.preventDefault()
          onToggle()
        }}
        aria-expanded={expanded}
        aria-label={toggleDetailsLabel}
      >
        <ReviewIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <PrChecksRowHeader row={row} />
          <div className="mt-1 truncate text-[12px] text-foreground/90">{row.title}</div>
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            {showStatusIcon && animateStatusIcon ? (
              <SpinnerFrame>
                <StatusIcon className={cn('block size-3', CHECK_COLOR[row.checkTone])} />
              </SpinnerFrame>
            ) : showStatusIcon ? (
              <StatusIcon className={cn('size-3 shrink-0', CHECK_COLOR[row.checkTone])} />
            ) : null}
            <span className="truncate">{row.summary}</span>
            {row.repo ? <span className="shrink-0">· {row.repo.displayName}</span> : null}
            {row.branch ? (
              <span className="flex min-w-0">
                <span className="shrink-0 whitespace-pre">· </span>
                <SmartTruncate mode="path" text={row.branch} />
              </span>
            ) : null}
          </div>
          {row.detailNames.length > 0 ? (
            <div className="mt-1 truncate text-[11px] text-muted-foreground">
              {row.detailNames.join(', ')}
            </div>
          ) : null}
        </div>
        {row.reviewUrl ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="rounded p-1 text-muted-foreground opacity-80 hover:bg-accent hover:text-foreground group-hover:opacity-100"
                aria-label={openExternalLabel}
                onClick={(event) => {
                  event.stopPropagation()
                  openAppHttpLink(row.reviewUrl!, { event })
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <ExternalLink className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left">{openExternalLabel}</TooltipContent>
          </Tooltip>
        ) : null}
        <ChevronRight
          className={cn(
            'mt-1 size-3 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-90'
          )}
        />
      </div>
      {expanded ? (
        <div className="border-t border-border">
          <ChecksList
            checks={row.checks}
            checksLoading={row.isRefreshing}
            checkDetailsContextKey={row.refreshIdentity}
            onLoadCheckDetails={onLoadCheckDetails}
            githubRepository={row.githubRepository ?? null}
            worktreeId={row.worktree.id}
            detailsStickySurface="card"
          />
        </div>
      ) : null}
    </div>
  )
}

function PrChecksRowHeader({ row }: { row: ParentPrChecksRow }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-[13px] font-medium text-foreground">
        {row.worktree.displayName}
      </span>
      {row.reviewLabel ? <StatusBadge variant="tag">{row.reviewLabel}</StatusBadge> : null}
      {row.reviewState ? (
        <StatusBadge variant="dot" tone={getReviewStateTone(row.reviewState)} compact>
          {getStateLabel({ type: 'pr', state: row.reviewState }, t)}
        </StatusBadge>
      ) : null}
    </div>
  )
}
