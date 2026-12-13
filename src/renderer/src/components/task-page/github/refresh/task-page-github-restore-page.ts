import type { TaskPageGitHubLandingRefreshModel } from './task-page-github-landing-refresh-model'
import { useAppStore } from '@/store/index'
import { taskPageGitHubResumeCache } from '@/components/task-page/github/cache/task-page-github-resume-cache'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import { taskPageToGitHubApiPage } from '../../../../../../shared/work-items/work-item-pagination'
import { overlayPendingOnTaskPagePages } from '@/components/task-page/github/mutations/task-page-github-work-item-mutation-pages'
import { resolveEmptyPageOutcome } from '../../../../../../shared/work-items/work-item-empty-page'
import type { getTaskPageGitHubRepoArgs } from '@/components/task-page/task-page-source-context'

export function restoreNumberedGitHubTaskPage(params: {
  model: TaskPageGitHubLandingRefreshModel
  repoArgs: ReturnType<typeof getTaskPageGitHubRepoArgs>
  q: string
  targetPage: number
  cachedTargetPage: { items: GitHubWorkItem[]; cachedAt: number } | null
  wake: { wakeWslDistro?: boolean }
  isCancelled: () => boolean
}): void {
  const { model, repoArgs, q, targetPage, cachedTargetPage, wake, isCancelled } = params
  const {
    selectedRepos,
    paginationGenerationRef,
    githubPerRepoPageLimit,
    githubPageSize,
    githubResumeContextKey,
    setPages,
    setCurrentPage,
    pagesRef,
    currentPageRef,
    pendingGithubScrollRestoreRef,
    setPaginationLoading,
    setLoadingTargetPage,
    setTasksLoading,
    fetchWorkItemsNextPage
  } = model
  const requestGeneration = paginationGenerationRef.current
  if (!cachedTargetPage) {
    setPaginationLoading(true)
    setLoadingTargetPage(targetPage)
  }
  void fetchWorkItemsNextPage(
    repoArgs,
    githubPerRepoPageLimit,
    githubPageSize,
    q,
    taskPageToGitHubApiPage(targetPage),
    wake
  )
    .then((result) => {
      if (!result) {
        return
      }
      const { items, failedCount, errorTypes } = result
      if (isCancelled() || paginationGenerationRef.current !== requestGeneration) {
        return
      }
      if (items.length === 0) {
        const { reason } = resolveEmptyPageOutcome({
          target: targetPage,
          failedCount,
          errorTypes,
          countedTotalPages: null
        })
        if (reason === 'load-failed' && cachedTargetPage) {
          return
        }
        pendingGithubScrollRestoreRef.current = 0
        currentPageRef.current = 0
        setCurrentPage(0)
        const next = [pagesRef.current[0] ?? []]
        pagesRef.current = next
        setPages(next)
        return
      }
      const restoredItems = overlayPendingOnTaskPagePages([items])[0] ?? []
      taskPageGitHubResumeCache.write(
        githubResumeContextKey,
        targetPage,
        restoredItems,
        undefined,
        selectedRepos.map((repo) => useAppStore.getState().githubSourceCollections.context(repo))
      )
      const next = [...pagesRef.current]
      while (next.length <= targetPage) {
        next.push(null)
      }
      next[targetPage] = restoredItems
      pagesRef.current = next
      setPages(next)
    })
    .catch((error) => {
      console.error('Failed to restore GitHub task page:', error)
    })
    .finally(() => {
      if (!isCancelled() && paginationGenerationRef.current === requestGeneration) {
        setPaginationLoading(false)
        setLoadingTargetPage(null)
        setTasksLoading(false)
      }
    })
}
