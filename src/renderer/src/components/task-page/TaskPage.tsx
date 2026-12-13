import React, { useLayoutEffect, useRef } from 'react'
import { markTasksOpenMounted } from './task-page-open-trace'
import { useTaskPageStoreBindings } from './use-task-page-store-bindings'
import { useTaskPageRepoSelection } from './use-task-page-repo-selection'
import { useTaskPageRuntimeHosts } from './use-task-page-runtime-hosts'
import { useTaskPageSourceAvailability } from './use-task-page-source-availability'
import { useTaskPageProviderState } from './use-task-page-provider-state'
import { useTaskPageGitHubListState } from './github/listing/use-task-page-github-list-state'
import { useTaskPageGitHubDetail } from './github/use-task-page-github-detail'
import { useTaskPageGitHubCacheReconciliation } from './github/cache/use-task-page-github-cache-reconciliation'
import { useTaskPageGitHubIssueDraft } from './github/issue-creation/use-task-page-github-issue-draft'
import { useTaskPageDetailRouting } from './use-task-page-detail-routing'
import { useTaskPageLinearViewState } from './linear/use-task-page-linear-view-state'
import { useTaskPageResumeRestoration } from './use-task-page-resume-restoration'
import { useTaskPageProviderMetadata } from './use-task-page-provider-metadata'
import { useTaskPageGitLabLoading } from './gitlab/use-task-page-gitlab-loading'
import { useTaskPageLinearListSelection } from './linear/issues/use-task-page-linear-list-selection'
import { useTaskPageLinearListProjection } from './linear/issues/use-task-page-linear-list-projection'
import { useTaskPageLinearBoard } from './linear/issues/use-task-page-linear-board'
import { useTaskPageLinearCreationState } from './linear/creation/use-task-page-linear-creation-state'
import { useTaskPageGitHubMutationState } from './github/mutations/use-task-page-github-mutation-state'
import { useTaskPageGitHubListProjection } from './github/listing/use-task-page-github-list-projection'
import { useTaskPageGitHubSearchPagination } from './github/listing/use-task-page-github-search-pagination'
import { useTaskPageGitHubLandingRefresh } from './github/refresh/use-task-page-github-landing-refresh'
import { useTaskPageGitHubQuietRefresh } from './github/refresh/use-task-page-github-quiet-refresh'
import { useTaskPageSearchActions } from './use-task-page-search-actions'
import { useTaskPageWorkspaceActions } from './use-task-page-workspace-actions'
import { useTaskPageGitHubIssueCreation } from './github/issue-creation/use-task-page-github-issue-creation'
import { useTaskPageLinearProjectCreation } from './linear/creation/use-task-page-linear-project-creation'
import { useTaskPageLinearIssueCreation } from './linear/creation/use-task-page-linear-issue-creation'
import { useTaskPageGlobalEffects } from './use-task-page-global-effects'
import { useTaskPageLinearListEffects } from './linear/issues/use-task-page-linear-list-effects'
import { useTaskPageLinearInKnotportEffects } from './linear/issues/use-task-page-linear-in-knotport-effects'
import { useTaskPageLinearCollectionEffects } from './linear/projects/use-task-page-linear-collection-effects'
import { useTaskPageComposerActions } from './use-task-page-composer-actions'
import { TaskPageSurface } from './Surface'

export default function TaskPage({
  isActive = true
}: {
  isActive?: boolean
} = {}): React.JSX.Element {
  const stage1 = useTaskPageStoreBindings(isActive)
  const stage2 = useTaskPageRepoSelection(stage1)
  const stage3 = useTaskPageRuntimeHosts(stage2)
  const stage4 = useTaskPageSourceAvailability(stage3)
  const stage5 = useTaskPageProviderState(stage4)
  const stage6 = useTaskPageGitHubListState(stage5)
  const stage7 = useTaskPageGitHubDetail(stage6)
  const stage8 = useTaskPageGitHubCacheReconciliation(stage7)
  const stage9 = useTaskPageGitHubIssueDraft(stage8)
  const stage10 = useTaskPageDetailRouting(stage9)
  const stage11 = useTaskPageLinearViewState(stage10)
  const stage12 = useTaskPageResumeRestoration(stage11)
  const stage13 = useTaskPageProviderMetadata(stage12)
  const stage14 = useTaskPageGitLabLoading(stage13)
  const stage15 = useTaskPageLinearListSelection(stage14)
  const stage16 = useTaskPageLinearListProjection(stage15)
  const stage17 = useTaskPageLinearBoard(stage16)
  const stage18 = useTaskPageLinearCreationState(stage17)
  const stage19 = useTaskPageGitHubMutationState(stage18)
  const stage20 = useTaskPageGitHubListProjection(stage19)
  const stage21 = useTaskPageGitHubSearchPagination(stage20)
  const stage22 = useTaskPageGitHubLandingRefresh(stage21)
  const stage23 = useTaskPageGitHubQuietRefresh(stage22)
  const stage24 = useTaskPageSearchActions(stage23)
  const stage25 = useTaskPageWorkspaceActions(stage24)
  const stage26 = useTaskPageGitHubIssueCreation(stage25)
  const stage27 = useTaskPageLinearProjectCreation(stage26)
  const stage28 = useTaskPageLinearIssueCreation(stage27)
  const stage29 = useTaskPageGlobalEffects(stage28)
  const stage30 = useTaskPageLinearListEffects(stage29)
  const stage31 = useTaskPageLinearInKnotportEffects(stage30)
  const stage32 = useTaskPageLinearCollectionEffects(stage31)
  const stage33 = useTaskPageComposerActions(stage32)
  const mountedOnceRef = useRef(false)
  const traceCountsRef = useRef({ repoCount: 0, cachedRowCount: 0 })
  useLayoutEffect(() => {
    traceCountsRef.current = {
      repoCount: stage33.selectedRepos.length,
      cachedRowCount: stage33.filteredWorkItems.length
    }
  }, [stage33.filteredWorkItems.length, stage33.selectedRepos.length])
  useLayoutEffect(() => {
    if (!isActive) {
      return
    }
    const warm = mountedOnceRef.current
    mountedOnceRef.current = true
    markTasksOpenMounted({
      warm,
      repoCount: traceCountsRef.current.repoCount,
      cachedRowCount: traceCountsRef.current.cachedRowCount
    })
  }, [isActive])
  return <TaskPageSurface model={stage33} />
}
