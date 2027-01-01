import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupActivityList } from './workspace-cleanup-activity-list'
import { getWorkspaceCleanupSettingsSearchParts } from './workspace-cleanup-settings-search'
import type { WorkspaceCleanupHostReport } from './use-workspace-cleanup-host-activity'

/** What each run removed and kept, or why there is nothing to show. */
function LoadingActivity({ announce = true }: { announce?: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-settings-row=""
      role={announce ? 'status' : undefined}
      aria-label={
        announce ? t('emptyState.settings.loadingActivity', 'Loading activity') : undefined
      }
      className="space-y-2 py-2"
    >
      <Skeleton shape="control" className="h-9 w-full" />
      <Skeleton shape="control" className="h-9 w-full" />
    </div>
  )
}

export function WorkspaceCleanupActivitySection({
  hostReport,
  onRetry,
  retrying = false
}: {
  hostReport: WorkspaceCleanupHostReport
  onRetry?: () => void
  /** A read again asked for is on its way. */
  retrying?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const search = getWorkspaceCleanupSettingsSearchParts()
  const report = hostReport.state === 'ready' ? hostReport.report : null

  return (
    <SettingsGroup title={search.activity.title}>
      {hostReport.state === 'loading' ? (
        <LoadingActivity />
      ) : hostReport.state === 'error' ? (
        (() => {
          const failure = describeLoadFailure(
            hostReport.message,
            t('emptyState.settings.activityNoun', 'activity'),
            t,
            { title: t('emptyState.settings.activityLoadFailed', 'Couldn’t load activity') }
          )
          // The failure stands where the loading rows stood, over an unseen copy of them; the copy is
          // a row inside this one, which keeps the divider above.
          return (
            <div data-settings-row="" className="grid">
              <div aria-hidden className="invisible col-start-1 row-start-1">
                <LoadingActivity announce={false} />
              </div>
              <div className="col-start-1 row-start-1 self-center">
                <EmptyState
                  size="row"
                  kind={failure.kind}
                  title={failure.title}
                  description={failure.description}
                  details={failure.details}
                  primaryAction={
                    onRetry ? { retry: true, busy: retrying, onClick: onRetry } : undefined
                  }
                />
              </div>
            </div>
          )
        })()
      ) : report && report.runs.length === 0 ? (
        <div data-settings-row="">
          <EmptyState
            size="row"
            kind="first-use"
            title={t('emptyState.settings.noCleanupRuns', 'No cleanup runs yet')}
          />
        </div>
      ) : report && report.runs.length > 0 ? (
        <WorkspaceCleanupActivityList runs={report.runs} />
      ) : null}
    </SettingsGroup>
  )
}
