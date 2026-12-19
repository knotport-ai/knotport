import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  CROSS_REPO_DISPLAY_LIMIT,
  PER_REPO_FETCH_LIMIT,
  getTaskPagePerRepoLimit
} from '../../../../../shared/work-items/work-item-pagination'
import { useAppStore } from '@/store/index'
import { getTaskPageRepoSourceContext } from '../../../lib/work-items/task-repo-source-context'
import { getTaskPageGitHubRepoArgs } from '../task-page-source-context'
import type { TaskBoardTab } from './task-board-preferences'
import {
  combineTaskBoardReads,
  settleEachTaskBoardRead,
  type TaskBoardReadState,
  type TaskBoardSourceLoad
} from '../../../../../shared/work-items/task-board-load'
import {
  dedupeTaskBoardRows,
  taskBoardDoneSince,
  type TaskBoardFeedInput
} from './task-board-feed-input'

function githubQueries(tab: TaskBoardTab, doneSince: string) {
  const done = `state:all closed:>=${doneSince}`
  return tab === 'mine'
    ? {
        open: ['is:open assignee:@me', 'is:open review-requested:@me'],
        done: [`${done} assignee:@me`],
        reviewQuery: 'is:open review-requested:@me'
      }
    : { open: ['is:open'], done: [done], reviewQuery: null }
}

function stampGitHubItems(items: readonly GitHubWorkItem[], repo: Repo): GitHubWorkItem[] {
  const repoHostId = getRepoExecutionHostId(repo)
  return items.map((item) =>
    item.repoId && item.repoHostId ? item : { ...item, repoId: repo.id, repoHostId }
  )
}

const EMPTY_GITHUB_ITEMS: GitHubWorkItem[] = []
const githubItemKey = (item: GitHubWorkItem) =>
  `${item.repoId}:${item.repoHostId ?? ''}:${item.type}:${item.number}`

type GitHubFeedState = {
  key: string
  byQuery: ReadonlyMap<string, GitHubWorkItem[]>
  reads: ReadonlyMap<string, TaskBoardReadState>
  pages: number
  hasMore: boolean
}

type FetchAcrossResult = { items: GitHubWorkItem[]; githubUnavailable: boolean } | undefined

/** One query's answer: fresh rows replace its cached ones; a failed read keeps what it showed. */
function withAnswer(
  prev: GitHubFeedState,
  query: string,
  outcome: PromiseSettledResult<FetchAcrossResult>,
  openQueries: readonly string[],
  perRepoLimit: number
): GitHubFeedState {
  const result = outcome.status === 'fulfilled' ? outcome.value : undefined
  const failed = !result || result.githubUnavailable
  const byQuery = new Map(prev.byQuery)
  if (result) {
    byQuery.set(query, result.items)
  }
  const reads = new Map(prev.reads).set(query, failed ? 'failed' : 'answered')
  const hasMore = openQueries.some(
    (q) => reads.get(q) === 'answered' && (byQuery.get(q)?.length ?? 0) >= perRepoLimit
  )
  return { ...prev, byQuery, reads, hasMore }
}

export function useTaskBoardGitHubFeed(
  input: TaskBoardFeedInput,
  selected: boolean,
  active: boolean,
  nonce: number
) {
  const enabled = selected && active
  const fetchAcross = useAppStore((s) => s.fetchWorkItemsAcrossRepos)
  const fetchNextPage = useAppStore((s) => s.fetchWorkItemsNextPage)
  const getCached = useAppStore((s) => s.getCachedWorkItems)
  const { selectedRepos, selectedReposKey, unreachableTaskSourceHostIds, tab } = input
  const [doneSince] = useState(() => taskBoardDoneSince(Date.now()))
  const queries = useMemo(() => githubQueries(tab, doneSince), [tab, doneSince])
  const perRepoLimit = getTaskPagePerRepoLimit(
    selectedRepos.length,
    PER_REPO_FETCH_LIMIT,
    CROSS_REPO_DISPLAY_LIMIT
  )
  const displayLimit = perRepoLimit * Math.max(1, selectedRepos.length)
  // Why selected in the key: hiding the Tasks page keeps its rendered rows warm while pausing fetches.
  const requestKey = JSON.stringify([selected, selectedReposKey, queries, perRepoLimit])
  const readCached = useCallback((): GitHubFeedState => {
    const byQuery = new Map<string, GitHubWorkItem[]>()
    const reads = new Map<string, TaskBoardReadState>()
    for (const query of [...queries.open, ...queries.done]) {
      const items: GitHubWorkItem[] = []
      let cachedEverywhere = selectedRepos.length > 0
      for (const repo of selectedRepos) {
        const cached = getCached(
          repo.id,
          perRepoLimit,
          query,
          repo.path,
          getTaskPageRepoSourceContext(repo, 'github')
        )
        if (cached) {
          items.push(...stampGitHubItems(cached, repo))
        } else {
          cachedEverywhere = false
        }
      }
      byQuery.set(query, items)
      reads.set(query, cachedEverywhere ? 'cached' : 'waiting')
    }
    return { key: requestKey, byQuery, reads, pages: 1, hasMore: false }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: requestKey names the repos and queries this read depends on.
  }, [requestKey, getCached])
  const [state, setState] = useState<GitHubFeedState>(() =>
    selected
      ? readCached()
      : { key: requestKey, byQuery: new Map(), reads: new Map(), pages: 1, hasMore: false }
  )
  const [loadingMore, setLoadingMore] = useState(false)
  const lastNonceRef = useRef(nonce)
  const current = state.key === requestKey ? state : null
  // Until a changed request's state lands, paint its cached rows instead of an empty board.
  const cachedFallback = useMemo(
    () => (selected && state.key !== requestKey ? readCached() : null),
    [selected, state.key, requestKey, readCached]
  )
  useEffect(() => {
    if (!enabled) {
      return
    }
    const force = lastNonceRef.current !== nonce
    lastNonceRef.current = nonce
    const all = [...queries.open, ...queries.done]
    if (state.key !== requestKey) {
      setState(readCached())
    } else if (force) {
      // A refresh keeps the cards on screen; the header shows it working instead of skeletons.
      setState((prev) => ({
        ...prev,
        reads: new Map(all.map((q) => [q, prev.byQuery.has(q) ? 'cached' : 'waiting']))
      }))
    }
    const repoArgs = getTaskPageGitHubRepoArgs(selectedRepos, unreachableTaskSourceHostIds)
    if (repoArgs.length === 0) {
      setState({
        key: requestKey,
        byQuery: new Map(),
        reads: new Map(all.map((q) => [q, 'answered'])),
        pages: 1,
        hasMore: false
      })
      return
    }
    let cancelled = false
    void settleEachTaskBoardRead(
      all.map((query) =>
        fetchAcross(repoArgs, perRepoLimit, displayLimit, query, force ? { force: true } : {})
      ),
      (index, outcome) => {
        if (!cancelled) {
          setState((prev) =>
            prev.key === requestKey
              ? withAnswer(prev, all[index], outcome, queries.open, perRepoLimit)
              : prev
          )
        }
      }
    )
    return () => {
      cancelled = true
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: requestKey and nonce define a read; repo arrays are rebuilt each render.
  }, [enabled, requestKey, nonce])
  const loadMore = useCallback(() => {
    if (!current?.hasMore || loadingMore) {
      return
    }
    const repoArgs = getTaskPageGitHubRepoArgs(selectedRepos, unreachableTaskSourceHostIds)
    const page = current.pages
    setLoadingMore(true)
    void Promise.all(
      queries.open.map((query) => fetchNextPage(repoArgs, perRepoLimit, displayLimit, query, page))
    )
      .then((results) => {
        setState((prev) => {
          if (prev.key !== requestKey) {
            return prev
          }
          const byQuery = new Map(prev.byQuery)
          let added = 0
          results.forEach((result, index) => {
            const query = queries.open[index]
            const next = result?.items ?? []
            added += next.length
            byQuery.set(query, [...(byQuery.get(query) ?? []), ...next])
          })
          return { ...prev, byQuery, pages: page + 1, hasMore: added > 0 }
        })
      })
      .finally(() => setLoadingMore(false))
  }, [
    current,
    loadingMore,
    selectedRepos,
    unreachableTaskSourceHostIds,
    queries,
    fetchNextPage,
    perRepoLimit,
    displayLimit,
    requestKey
  ])
  const byQuery = current?.byQuery ?? cachedFallback?.byQuery ?? null
  const reads = current?.reads ?? cachedFallback?.reads ?? null
  const partState = (part: readonly string[]): TaskBoardReadState =>
    reads ? combineTaskBoardReads(part.map((q) => reads.get(q) ?? 'waiting')) : 'waiting'
  const load: TaskBoardSourceLoad = enabled
    ? { open: partState(queries.open), done: partState(queries.done) }
    : { open: 'answered', done: 'answered' }
  const openCount = queries.open.reduce((sum, q) => sum + (byQuery?.get(q)?.length ?? 0), 0)
  // As before, a failed read with no open rows is an error, but only once open work has settled.
  const failed =
    (load.open === 'failed' || load.done === 'failed') &&
    load.open !== 'waiting' &&
    load.open !== 'cached'
  const items = useMemo(
    () =>
      selected && byQuery
        ? dedupeTaskBoardRows(
            [...queries.open, ...queries.done].flatMap((query) => byQuery.get(query) ?? []),
            githubItemKey
          )
        : EMPTY_GITHUB_ITEMS,
    [selected, byQuery, queries]
  )
  const reviewRequested = useMemo(
    () =>
      new Set(
        queries.reviewQuery && byQuery
          ? (byQuery.get(queries.reviewQuery) ?? []).map(githubItemKey)
          : []
      ),
    [byQuery, queries]
  )
  return {
    items,
    reviewRequested,
    load,
    error: enabled && failed && openCount === 0 ? 'github' : null,
    hasMore: selected && Boolean(current?.hasMore),
    loadingMore,
    loadMore
  }
}
