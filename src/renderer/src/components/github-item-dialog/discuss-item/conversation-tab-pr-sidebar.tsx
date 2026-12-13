import React from 'react'
import type { PRCheckDetail } from '../../../../../shared/github/checks/check-types'
import type { GitHubAssignableUser } from '../../../../../shared/github/pull-requests/pull-request-types'
import type {
  GitHubWorkItem,
  GitHubWorkItemDetails
} from '../../../../../shared/github/work-items/work-item-types'
import type { TaskSourceContext } from '../../../../../shared/work-items/task-source-context'
import { PRAssigneesPanel } from '@/components/github/PRAssigneesPanel'
import type { GitHubItemDialogProjectOrigin } from '../load-item-details/github-item-dialog-types'
import { ChecksTab } from '../inspect-pull-request/checks-tab'
import { PRActionsPanel } from '../land-pull-request/pr-actions-panel'
import { PRReviewersPanel } from '../land-pull-request/pr-reviewers-panel'

export function ConversationTabPRSidebar({
  item,
  repoPath,
  sourceContext,
  projectOrigin,
  localState,
  onStateChange,
  onMutated,
  loading,
  detailsLoaded,
  headSha,
  checks,
  onChecksUpdated,
  onReviewersRequested,
  compact = false
}: {
  item: GitHubWorkItem
  repoPath: string | null
  sourceContext?: TaskSourceContext | null
  projectOrigin: GitHubItemDialogProjectOrigin | undefined
  localState: GitHubWorkItem['state']
  onStateChange: (state: GitHubWorkItem['state']) => void
  onMutated: () => void
  loading: boolean
  detailsLoaded: boolean
  headSha: string | undefined
  checks: GitHubWorkItemDetails['checks']
  onChecksUpdated: (checks: PRCheckDetail[]) => void
  onReviewersRequested: (reviewRequests: GitHubAssignableUser[]) => void
  /** A narrow pane: merge and close, then assignees beside reviewers, above the thread; Checks keep their tab. */
  compact?: boolean
}): React.JSX.Element {
  const people = (
    <>
      <PRAssigneesPanel
        item={item}
        repoPath={repoPath}
        projectOrigin={projectOrigin}
        sourceContext={sourceContext}
        onMutated={onMutated}
      />
      <PRReviewersPanel
        item={item}
        loading={loading}
        repoPath={repoPath}
        sourceContext={sourceContext}
        projectOrigin={projectOrigin}
        onReviewersRequested={onReviewersRequested}
        onMutated={onMutated}
      />
    </>
  )
  if (compact) {
    return (
      <div className="flex min-w-0 flex-col gap-4 border-b border-border/60 pb-4">
        <PRActionsPanel
          item={item}
          headSha={headSha}
          repoPath={repoPath}
          repoId={item.repoId}
          sourceContext={sourceContext}
          projectOrigin={projectOrigin}
          localState={localState}
          onStateChange={onStateChange}
          onMutated={onMutated}
          compact
        />
        <div className="grid min-w-0 grid-cols-2 gap-4">{people}</div>
      </div>
    )
  }
  return (
    <div className="flex h-fit flex-col gap-5 xl:sticky xl:top-4">
      <PRActionsPanel
        item={item}
        headSha={headSha}
        repoPath={repoPath}
        repoId={item.repoId}
        sourceContext={sourceContext}
        projectOrigin={projectOrigin}
        localState={localState}
        onStateChange={onStateChange}
        onMutated={onMutated}
      />
      {people}
      <aside className="overflow-hidden rounded-lg border border-border/50 bg-card/50 shadow-xs">
        <ChecksTab
          item={item}
          repoPath={repoPath}
          repoId={item.repoId}
          sourceContext={sourceContext}
          headSha={headSha}
          checks={checks}
          loading={loading || !detailsLoaded}
          onChecksUpdated={onChecksUpdated}
        />
      </aside>
    </div>
  )
}
