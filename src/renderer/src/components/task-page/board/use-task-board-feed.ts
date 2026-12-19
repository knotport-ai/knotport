import { useCallback, useMemo, useState } from 'react'
import type { ProviderCheckSummary } from '../../../../../shared/github/pull-requests/pull-request-types'
import type { TaskProvider } from '../../../../../shared/work-items/task-providers'
import type { TaskBoardSourceLoad } from '../../../../../shared/work-items/task-board-load'
import {
  githubTaskBoardItem,
  gitlabTaskBoardItem,
  linearTaskBoardItem,
  type TaskBoardItem
} from './task-board-items'
import type { TaskBoardFeedInput } from './task-board-feed-input'
import { useTaskBoardGitHubFeed } from './use-task-board-github-feed'
import { useTaskBoardGitLabFeed } from './use-task-board-gitlab-feed'
import { useTaskBoardLinearFeed } from './use-task-board-linear-feed'

export type TaskBoardFeed = {
  items: readonly TaskBoardItem[]
  /** Each provider's open-work and Done reads; disabled providers count as settled. */
  loads: readonly TaskBoardSourceLoad[]
  errors: readonly string[]
  hasMore: boolean
  loadingMore: boolean
  loadMore: () => void
  refresh: () => void
  /** GitHub item keys whose viewer review was requested by the Assigned to me read. */
  reviewRequestedKeys: ReadonlySet<string>
  patchChecks: (key: string, summary: ProviderCheckSummary) => void
}

export function useTaskBoardFeed(input: TaskBoardFeedInput): TaskBoardFeed {
  const [nonce, setNonce] = useState(0)
  const effectiveNonce = nonce + input.invalidationNonce
  const selected = (provider: TaskProvider) => input.providers.includes(provider)
  const github = useTaskBoardGitHubFeed(input, selected('github'), input.active, effectiveNonce)
  const gitlab = useTaskBoardGitLabFeed(input, selected('gitlab'), input.active, effectiveNonce)
  const linear = useTaskBoardLinearFeed(
    input,
    selected('linear') && input.linearConnected,
    input.active,
    effectiveNonce
  )
  const [checks, setChecks] = useState<ReadonlyMap<string, ProviderCheckSummary>>(new Map())
  const patchChecks = useCallback((key: string, summary: ProviderCheckSummary) => {
    setChecks((prev) => (prev.get(key) === summary ? prev : new Map(prev).set(key, summary)))
  }, [])
  const { repos } = input
  const items = useMemo(() => {
    const merged = [
      ...github.items.map((item) => githubTaskBoardItem(item, repos)),
      ...gitlab.items.map((item) => gitlabTaskBoardItem(item, repos)),
      ...linear.items.map(linearTaskBoardItem)
    ]
    for (const item of merged) {
      const patched = item.checksSummary ? undefined : checks.get(item.key)
      if (patched) {
        item.checksSummary = patched
      }
    }
    return merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }, [github.items, gitlab.items, linear.items, repos, checks])
  const reviewRequestedKeys = useMemo(
    () =>
      new Set([
        ...[...github.reviewRequested].map((key) => `github:${key}`),
        ...(gitlab.reviewRequestedKeys ?? [])
      ]),
    [github.reviewRequested, gitlab.reviewRequestedKeys]
  )
  const errors = [github.error, gitlab.error, linear.error].filter((error): error is string =>
    Boolean(error)
  )
  const loads = [github.load, gitlab.load, linear.load]
  return {
    items,
    loads,
    errors,
    hasMore: github.hasMore,
    loadingMore: github.loadingMore,
    loadMore: github.loadMore,
    refresh: () => setNonce((value) => value + 1),
    reviewRequestedKeys,
    patchChecks
  }
}
