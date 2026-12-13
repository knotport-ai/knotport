// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { FetchWorkItemsAcrossReposOptions } from '@/store/github/github-slice-contract'
import { writeWorkItemsSwrSnapshot } from '@/store/github/cache/work-items-swr-storage'
import type { TaskPageGitHubLandingRefreshModel } from './task-page-github-landing-refresh-model'
import { runTaskPageGitHubLandingRefresh } from './task-page-github-landing-refresh-run'

function makePr(repoId: string, number: number, title: string, updatedAt: string): GitHubWorkItem {
  return {
    id: `pr:${number}`,
    repoId,
    type: 'pr',
    number,
    title,
    state: 'open',
    url: `https://github.com/acme/${repoId}/pull/${number}`,
    labels: [],
    updatedAt,
    author: 'alice',
    prRepo: { owner: 'acme', repo: repoId, host: 'github.com' }
  }
}

function makeRepo(id: string): Repo {
  return {
    id,
    path: `/repos/${id}`,
    displayName: `acme/${id}`,
    badgeColor: '#000',
    addedAt: 1,
    upstream: { owner: 'acme', repo: id, host: 'github.com' }
  }
}

function createHarness(options: {
  repos: Repo[]
  getCachedWorkItems?: (repoId: string) => readonly GitHubWorkItem[] | null
  fetchWorkItemsAcrossRepos: (
    repos: unknown[],
    perRepoLimit: number,
    displayLimit: number,
    query: string,
    opts?: FetchWorkItemsAcrossReposOptions
  ) => Promise<
    | {
        items: GitHubWorkItem[]
        failedCount: number
        githubUnavailable: boolean
        requestFailureCount?: number
      }
    | undefined
  >
}) {
  const state = {
    pages: [[]] as (GitHubWorkItem[] | null)[],
    currentPage: 0,
    tasksLoading: false,
    tasksRefreshing: false,
    tasksFiltering: true,
    githubListRevalidating: false,
    tasksError: null as string | null,
    failedCount: 0,
    githubUnavailable: false,
    landingRequestKey: ''
  }
  const pagesRef = { current: state.pages }
  const currentPageRef = { current: 0 }

  const model = {
    fetchWorkItemsAcrossRepos: options.fetchWorkItemsAcrossRepos,
    getCachedWorkItems: options.getCachedWorkItems ?? (() => null),
    workItemsInvalidationNonce: 0,
    selectedRepos: options.repos,
    taskSource: 'github' as const,
    taskResumeApplied: true,
    githubMode: 'items' as const,
    appliedTaskSearch: 'is:pr is:open',
    setTasksLoading: (v: boolean) => {
      state.tasksLoading = v
    },
    setLandingRequestKey: (v: string) => {
      state.landingRequestKey = v
    },
    selectedReposKey: options.repos.map((r) => r.id).join('|'),
    setTasksRefreshing: (v: boolean) => {
      state.tasksRefreshing = v
    },
    setTasksFiltering: (v: boolean) => {
      state.tasksFiltering = v
    },
    setGithubListRevalidating: (v: boolean) => {
      state.githubListRevalidating = v
    },
    setTasksError: (v: string | null) => {
      state.tasksError = v
    },
    setFailedCount: (v: number) => {
      state.failedCount = v
    },
    setGithubUnavailable: (v: boolean) => {
      state.githubUnavailable = v
    },
    taskRefreshNonce: 0,
    lastFetchedNonceRef: { current: -1 },
    lastFetchedInvalidationNonceRef: { current: 0 },
    paginationGenerationRef: { current: 0 },
    landingGitHubRefreshKeysRef: { current: new Set<string>() },
    githubPerRepoPageLimit: 20,
    githubPageSize: 40,
    githubResumeContextKey: 'ctx:all-projects:prs',
    setPages: (
      update:
        | (GitHubWorkItem[] | null)[]
        | ((prev: (GitHubWorkItem[] | null)[]) => (GitHubWorkItem[] | null)[])
    ) => {
      state.pages = typeof update === 'function' ? update(state.pages) : update
      pagesRef.current = state.pages
    },
    setCurrentPage: (v: number) => {
      state.currentPage = v
      currentPageRef.current = v
    },
    pagesRef,
    currentPageRef,
    githubResumeConsumedRef: { current: true },
    githubResumeContextRef: { current: '' },
    pendingGithubScrollRestoreRef: { current: null },
    setPaginationLoading: () => {},
    setLoadingTargetPage: () => {},
    setCountedTotalPages: () => {},
    setProvenPageLimit: () => {},
    countedTotalPagesRef: { current: null },
    hardRefreshEpochRef: { current: 0 },
    fetchWorkItemsNextPage: vi.fn(),
    countWorkItemsAcrossRepos: vi.fn().mockResolvedValue(undefined),
    retryingSourceKeys: new Set<string>(),
    setRetryingSourceKeys: () => {},
    githubWorkItemMutationQueryKey: 'query:prs',
    unreachableTaskSourceHostIds: new Set<string>(),
    recheckUnreachableTaskSourceHosts: () => {}
  } as unknown as TaskPageGitHubLandingRefreshModel

  return { state, model }
}

describe('runTaskPageGitHubLandingRefresh SWR and incremental rendering', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('renders persisted SWR rows immediately without flashing skeleton and updates in place on background refresh', async () => {
    const repos = [makeRepo('repo-a'), makeRepo('repo-b')]
    const cachedPr = makePr('repo-a', 101, 'Cached PR', '2026-12-10T05:00:00Z')
    const freshPr = makePr('repo-a', 102, 'Fresh PR', '2026-12-10T07:00:00Z')
    writeWorkItemsSwrSnapshot(['repo-a', 'repo-b'], 'is:pr is:open', [cachedPr])

    let resolveNetwork!: (value: {
      items: GitHubWorkItem[]
      failedCount: number
      githubUnavailable: boolean
    }) => void
    const networkPromise = new Promise<{
      items: GitHubWorkItem[]
      failedCount: number
      githubUnavailable: boolean
    }>((resolve) => {
      resolveNetwork = resolve
    })

    const { state, model } = createHarness({
      repos,
      fetchWorkItemsAcrossRepos: () => networkPromise
    })

    const cancel = runTaskPageGitHubLandingRefresh(model)

    // Synchronous SWR paint: rows are visible immediately, skeleton flags are false, subtle refresh spinner is active.
    expect(state.pages[0]?.map((item) => item.number)).toEqual([101])
    expect(state.tasksLoading).toBe(false)
    expect(state.tasksFiltering).toBe(false)
    expect(state.tasksRefreshing).toBe(true)
    expect(state.githubListRevalidating).toBe(true)

    // Background refresh completes and reconciles rows in place.
    resolveNetwork({ items: [freshPr, cachedPr], failedCount: 0, githubUnavailable: false })
    await networkPromise
    await Promise.resolve()

    expect(state.pages[0]?.map((item) => item.number)).toEqual([102, 101])
    expect(state.tasksLoading).toBe(false)
    expect(state.tasksRefreshing).toBe(false)
    expect(state.githubListRevalidating).toBe(false)
    cancel?.()
  })

  it('clears the cold-open skeleton as soon as the first fast batch emits via onProgress while a slow repo is still pending', async () => {
    const repos = [makeRepo('repo-fast'), makeRepo('repo-slow')]
    const fastPr = makePr('repo-fast', 201, 'Fast repo PR', '2026-12-10T07:00:00Z')
    let capturedOnProgress: FetchWorkItemsAcrossReposOptions['onProgress']
    let resolveNetwork!: (value: {
      items: GitHubWorkItem[]
      failedCount: number
      githubUnavailable: boolean
    }) => void
    const networkPromise = new Promise<{
      items: GitHubWorkItem[]
      failedCount: number
      githubUnavailable: boolean
    }>((resolve) => {
      resolveNetwork = resolve
    })

    const { state, model } = createHarness({
      repos,
      fetchWorkItemsAcrossRepos: (_repos, _perRepo, _display, _query, opts) => {
        capturedOnProgress = opts?.onProgress
        return networkPromise
      }
    })

    const cancel = runTaskPageGitHubLandingRefresh(model)

    // Initially cold with 0 cached rows -> skeleton shown while awaiting first batch.
    expect(state.tasksLoading).toBe(true)
    expect(state.pages[0]).toEqual([])

    // Fast repo completes -> onProgress paints rows immediately and clears skeleton!
    capturedOnProgress?.({
      items: [fastPr],
      completedCount: 1,
      totalCount: 2,
      failedCount: 0
    })

    expect(state.pages[0]?.map((item) => item.number)).toEqual([201])
    expect(state.tasksLoading).toBe(false)
    expect(state.tasksFiltering).toBe(false)
    expect(state.tasksRefreshing).toBe(true)

    // Slow repo eventually times out cleanly with failedCount: 1.
    resolveNetwork({ items: [fastPr], failedCount: 1, githubUnavailable: false })
    await networkPromise
    await Promise.resolve()

    expect(state.failedCount).toBe(1)
    expect(state.tasksRefreshing).toBe(false)
    expect(state.githubListRevalidating).toBe(false)
    cancel?.()
  })
})
