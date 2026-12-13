import { githubTaskBinding } from '@/lib/work-items/github/github-task-observation'
import { githubRepoIdentityKey } from '../../../../../shared/github/repositories/repository-identity-key'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import { getTaskSourceCacheScope } from '../../../../../shared/work-items/task-source-context'
import { sortWorkItemsByRecency } from '../../../../../shared/work-items/work-item-order'
import type { AppState } from '../../types'
import { workItemsCacheKey } from '../cache/cache-identity'
import type {
  GitHubWorkItemRepoArg,
  GitHubWorkItemsAggregateProgress
} from '../github-slice-contract'
import {
  findGitHubWorkItemRepo,
  getCanonicalGitHubWorkItemRepoKey,
  getWorkItemsCacheKeyForOwner
} from './work-item-routing'

export const DEFAULT_MULTI_REPO_TIMEOUT_MS = 12_000

/** Collapse duplicate worktrees/clones pointing to the same GitHub repository, host, account, and preference. */
export function deduplicateWorkItemRepos(
  state: AppState,
  repos: readonly GitHubWorkItemRepoArg[]
): GitHubWorkItemRepoArg[] {
  const seen = new Set<string>()
  const unique: GitHubWorkItemRepoArg[] = []
  for (const repoArg of repos) {
    const canonicalKey = getCanonicalGitHubWorkItemRepoKey(state, repoArg)
    if (canonicalKey) {
      if (seen.has(canonicalKey)) {
        continue
      }
      seen.add(canonicalKey)
    }
    unique.push(repoArg)
  }
  return unique
}

/** Deduplicate merged items across repos so worktree clones never produce duplicate PR rows. */
export function deduplicateMergedWorkItems(items: readonly GitHubWorkItem[]): GitHubWorkItem[] {
  const seen = new Set<string>()
  const unique: GitHubWorkItem[] = []
  for (const item of items) {
    const key = item.prRepo
      ? `${item.type}:${githubRepoIdentityKey(item.prRepo)}:${item.number}`
      : item.url
        ? `${item.type}:${item.url}`
        : `${item.repoId}:${item.id}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    unique.push(item)
  }
  return unique
}

/** Bound an individual repo fetch without leaking timers so one hanging repo cannot stall All projects. */
export function withPerRepoTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined
): Promise<T> {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`GitHub work-item request timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

export function getStaleCachedWorkItemsForRepo(
  state: AppState,
  repoArg: GitHubWorkItemRepoArg,
  perRepoLimit: number,
  query: string
): readonly GitHubWorkItem[] | null | undefined {
  const key =
    repoArg.sourceContext?.provider === 'github'
      ? workItemsCacheKey(
          repoArg.repoId,
          perRepoLimit,
          query,
          getTaskSourceCacheScope(repoArg.sourceContext),
          (() => {
            const repo = findGitHubWorkItemRepo(
              state,
              repoArg.repoId,
              repoArg.path,
              repoArg.sourceContext
            )
            return repo && githubTaskBinding(repo)
          })()
        )
      : getWorkItemsCacheKeyForOwner(state, repoArg.repoId, perRepoLimit, query, repoArg.path)
  return state.workItemsCache[key]?.data
}

/** Coalesce incremental per-repo settlements into one microtask progress emission. */
export function createWorkItemsProgressEmitter(
  totalCount: number,
  displayLimit: number,
  onProgress: ((progress: GitHubWorkItemsAggregateProgress) => void) | undefined
): {
  record: (index: number, items: readonly GitHubWorkItem[] | undefined, failedCount: number) => void
  finish: () => void
} {
  const settledItemsByIndex: (readonly GitHubWorkItem[] | undefined)[] = Array.from(
    { length: totalCount },
    () => undefined
  )
  let completedCount = 0
  let latestFailedCount = 0
  let scheduled = false
  let done = false
  return {
    record(index, items, failedCount) {
      settledItemsByIndex[index] = items
      completedCount += 1
      latestFailedCount = failedCount
      if (!onProgress || done || scheduled) {
        return
      }
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        if (done) {
          return
        }
        const partialItems = sortWorkItemsByRecency(
          deduplicateMergedWorkItems(settledItemsByIndex.flatMap((result) => result ?? [])),
          (item) => item
        ).slice(0, displayLimit)
        onProgress({
          items: partialItems,
          completedCount,
          totalCount,
          failedCount: latestFailedCount
        })
      })
    },
    finish() {
      done = true
    }
  }
}
