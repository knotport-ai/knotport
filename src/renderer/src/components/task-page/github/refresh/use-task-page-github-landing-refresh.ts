import type { TaskPageGitHubSearchPaginationModel } from '../listing/use-task-page-github-search-pagination'
import { useEffect } from 'react'
import { runTaskPageGitHubLandingRefresh } from './task-page-github-landing-refresh-run'
export function useTaskPageGitHubLandingRefresh(model: TaskPageGitHubSearchPaginationModel) {
  const {
    taskPageActive,
    workItemsInvalidationNonce,
    selectedReposKey,
    taskSource,
    taskResumeApplied,
    githubMode,
    appliedTaskSearch,
    taskRefreshNonce,
    githubWorkItemMutationQueryKey,
    unreachableTaskSourceHostKey
  } = model
  useEffect(() => {
    if (!taskPageActive) {
      return
    }
    return runTaskPageGitHubLandingRefresh(model)
    // Why: selectedReposKey covers every repo field read by the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    taskPageActive,
    selectedReposKey,
    appliedTaskSearch,
    taskRefreshNonce,
    taskSource,
    githubMode,
    workItemsInvalidationNonce,
    taskResumeApplied,
    githubWorkItemMutationQueryKey,
    unreachableTaskSourceHostKey
  ])

  // Nonce rerenders must not cancel shared in-flight/trailing bookkeeping; only true unmount does.
  return model
}
export type TaskPageGitHubLandingRefreshModel = ReturnType<typeof useTaskPageGitHubLandingRefresh>
