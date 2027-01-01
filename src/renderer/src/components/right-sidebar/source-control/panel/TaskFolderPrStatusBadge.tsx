import { statusBadgeVariants } from '@/components/ui/status-badge'
import { getCheckStatusTone } from '@/components/github/review-state-presentation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Clock, ExternalLink, GitPullRequest, RefreshCw, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { TaskFolderMemberCheckout } from '../../../../../../shared/project/task-folder/task-folder-types'
import type { MultiRepoRepositoryStatus } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { CheckStatus } from '../../../../../../shared/github/pull-requests/pull-request-types'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openSystemHttpLink } from '@/lib/browser/navigation/http-link-routing'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SmartTruncate } from '@/components/ui/smart-truncate'

type MemberPrEntry = {
  rootPath: string
  sourcePath: string
  displayName: string
  branch: string
  /** Whether this branch's lookup has ever answered; until then its pull request is unknown. */
  known: boolean
  review: HostedReviewInfo | null
}

type TaskFolderPrStatusBadgeProps = {
  repositories: readonly MultiRepoRepositoryStatus[]
  members: readonly TaskFolderMemberCheckout[]
  onPushAndPr?: (rootPath: string, displayName: string) => void
}

function aggregateCheckStatus(reviews: readonly HostedReviewInfo[]): CheckStatus {
  const active = reviews.filter((review) => review.state === 'open' || review.state === 'draft')
  if (active.length === 0) {
    return 'neutral'
  }
  if (active.some((review) => review.status === 'failure')) {
    return 'failure'
  }
  if (active.some((review) => review.status === 'pending')) {
    return 'pending'
  }
  if (active.every((review) => review.status === 'success')) {
    return 'success'
  }
  return 'neutral'
}

function CheckStatusIcon({ status }: { status: CheckStatus }): React.JSX.Element | null {
  if (status === 'success') {
    return <CheckCircle2 className="size-3 shrink-0 text-status-success" />
  }
  if (status === 'failure') {
    return <XCircle className="size-3 shrink-0 text-destructive" />
  }
  if (status === 'pending') {
    return <Clock className="size-3 shrink-0 text-status-warning-text" />
  }
  return null
}

/** A branch's lookup, so an answer for one branch never stands for another on the same checkout. */
const answerKey = (entry: { rootPath: string; branch: string }): string =>
  `${entry.rootPath}::${entry.branch}`

export function TaskFolderPrStatusBadge({
  repositories,
  members,
  onPushAndPr
}: TaskFolderPrStatusBadgeProps): React.JSX.Element | null {
  const t = useTranslate()
  const [reviewsByRoot, setReviewsByRoot] = useState<Record<string, HostedReviewInfo | null>>({})
  const [refreshing, setRefreshing] = useState(false)
  const requestSeqRef = useRef(0)

  const memberByCheckoutPath = useMemo(() => {
    const map = new Map<string, TaskFolderMemberCheckout>()
    for (const member of members) {
      map.set(member.checkoutPath, member)
    }
    return map
  }, [members])

  const targets = useMemo(
    () =>
      repositories
        .filter((repo) => Boolean(repo.branch && repo.branch !== 'HEAD'))
        .map((repo) => ({
          rootPath: repo.rootPath,
          sourcePath: memberByCheckoutPath.get(repo.rootPath)?.sourcePath ?? repo.rootPath,
          displayName: repo.displayName,
          branch: repo.branch ?? ''
        })),
    [repositories, memberByCheckoutPath]
  )

  const targetsRef = useRef(targets)
  useEffect(() => {
    targetsRef.current = targets
  }, [targets])

  const targetKey = useMemo(
    () => targets.map((entry) => `${entry.sourcePath}::${entry.branch}`).join('|'),
    [targets]
  )

  const loadReviews = useCallback(
    async (force: boolean): Promise<void> => {
      const currentTargets = targetsRef.current
      const seq = ++requestSeqRef.current
      if (currentTargets.length === 0) {
        setReviewsByRoot({})
        return
      }
      setRefreshing(true)
      const fetchHostedReview = useAppStore.getState().fetchHostedReviewForBranch
      let failedCount = 0
      const results = await Promise.all(
        currentTargets.map(async (entry) => {
          try {
            const review = await fetchHostedReview(entry.sourcePath, entry.branch, {
              admissionTier: 'status',
              ...(force ? { force: true, userRefresh: true } : {})
            })
            return { key: answerKey(entry), ok: true as const, review }
          } catch {
            failedCount += 1
            return { key: answerKey(entry), ok: false as const, review: null }
          }
        })
      )
      if (requestSeqRef.current !== seq) {
        return
      }
      // A refused lookup keeps its last answer; one never answered stays unknown, so nothing counts it.
      setReviewsByRoot((prev) => {
        const next: Record<string, HostedReviewInfo | null> = {}
        for (const item of results) {
          if (item.ok) {
            next[item.key] = item.review
          } else if (Object.hasOwn(prev, item.key)) {
            next[item.key] = prev[item.key] ?? null
          }
        }
        return next
      })
      if (force && failedCount > 0) {
        toast.error(
          t('sourceControl.multiRepo.prRefreshFailed', 'Could not refresh pull request status.')
        )
      }
      setRefreshing(false)
    },
    [t]
  )

  useEffect(() => {
    let cancelled = false
    const seq = ++requestSeqRef.current
    const currentTargets = targetsRef.current
    if (currentTargets.length === 0) {
      setReviewsByRoot({})
      return
    }
    const fetchHostedReview = useAppStore.getState().fetchHostedReviewForBranch
    void Promise.all(
      currentTargets.map(async (entry) => {
        try {
          const review = await fetchHostedReview(entry.sourcePath, entry.branch, {
            admissionTier: 'status'
          })
          return [[answerKey(entry), review] as const]
        } catch {
          return []
        }
      })
    ).then((results) => {
      if (!cancelled && requestSeqRef.current === seq) {
        setReviewsByRoot(Object.fromEntries(results.flat()))
      }
    })
    return () => {
      cancelled = true
    }
  }, [targetKey])

  if (targets.length === 0) {
    return null
  }

  const entries: MemberPrEntry[] = targets.map((entry) => ({
    ...entry,
    known: Object.hasOwn(reviewsByRoot, answerKey(entry)),
    review: reviewsByRoot[answerKey(entry)] ?? null
  }))
  // Counted once every branch's lookup has answered; until then, or while one was refused before it
  // ever answered, "0/2 PRs" would be a guess. The badge still opens to look them up again.
  const counted = entries.every((entry) => entry.known)
  const presentReviews = entries
    .map((entry) => entry.review)
    .filter((review): review is HostedReviewInfo => review !== null && review.state !== 'closed')
  const prCount = presentReviews.length
  const totalCount = entries.length
  const rollupStatus = aggregateCheckStatus(counted ? presentReviews : [])

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            statusBadgeVariants({ variant: 'wash', tone: getCheckStatusTone(rollupStatus) }),
            'px-2 transition-colors hover:bg-status-wash-hover focus-visible:ring-2 focus-visible:ring-ring'
          )}
          title={t('sourceControl.multiRepo.prSummaryTooltip', 'Pull requests across repositories')}
        >
          <GitPullRequest className="size-3 shrink-0" />
          {counted ? (
            <span className="tabular-nums">
              {t('sourceControl.multiRepo.prCountSummary', '{{open}}/{{total}} PRs', {
                open: prCount,
                total: totalCount
              })}
            </span>
          ) : null}
          <CheckStatusIcon status={rollupStatus} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">
            {t('sourceControl.multiRepo.prPopoverTitle', 'Pull requests')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={refreshing}
            onClick={() => void loadReviews(true)}
            aria-label={t('sourceControl.multiRepo.refreshPrs', 'Refresh pull requests')}
          >
            <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
          </Button>
        </div>
        <div className="space-y-1.5">
          {entries.map((entry) => (
            <div
              key={entry.rootPath}
              className="flex items-center justify-between gap-2 rounded-md bg-surface-inner px-2 py-1.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-foreground">{entry.displayName}</div>
                <SmartTruncate
                  mode="path"
                  text={entry.branch}
                  className="font-mono text-2xs text-muted-foreground"
                />
              </div>
              {entry.review && entry.review.state !== 'closed' ? (
                <button
                  type="button"
                  onClick={() => {
                    if (entry.review?.url) {
                      void openSystemHttpLink(entry.review.url)
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-2xs font-medium text-primary hover:bg-accent"
                  title={entry.review.title}
                >
                  <CheckStatusIcon status={entry.review.status} />
                  <span>#{entry.review.number}</span>
                  <ExternalLink className="size-2.5 opacity-75" />
                </button>
              ) : !entry.known ? null : onPushAndPr ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onPushAndPr(entry.rootPath, entry.displayName)}
                >
                  {t('sourceControl.multiRepo.createPrShort', 'Create PR')}
                </Button>
              ) : (
                <span className="text-2xs text-muted-foreground">
                  {t('sourceControl.multiRepo.noPr', 'No PR')}
                </span>
              )}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
