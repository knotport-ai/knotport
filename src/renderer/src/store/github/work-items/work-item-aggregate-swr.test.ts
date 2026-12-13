// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { AppState } from '../../types'
import {
  loadPersistedWorkItemsCache,
  readWorkItemsSwrSnapshot,
  savePersistedWorkItemsCache,
  WORK_ITEMS_SWR_MAX_ENTRIES,
  WORK_ITEMS_SWR_TTL_MS,
  writeWorkItemsSwrSnapshot
} from '../cache/work-items-swr-storage'
import { createWorkItemAggregateActions } from './work-item-aggregate-actions'

function makePr(
  repoId: string,
  owner: string,
  repo: string,
  number: number,
  updatedAt: string
): GitHubWorkItem {
  return {
    id: `pr:${number}`,
    repoId,
    type: 'pr',
    number,
    title: `${owner}/${repo} #${number}`,
    state: 'open',
    url: `https://github.com/${owner}/${repo}/pull/${number}`,
    labels: [],
    updatedAt,
    author: 'alice',
    prRepo: { owner, repo, host: 'github.com' }
  }
}

function makeRepo(id: string, path: string, owner: string, repo: string): Repo {
  return {
    id,
    path,
    displayName: `${owner}/${repo}`,
    badgeColor: '#000',
    addedAt: 1,
    upstream: { owner, repo, host: 'github.com' }
  }
}

describe('work-item aggregate deduplication, timeout isolation, and SWR persistence', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('deduplicates duplicate worktrees pointing to the same owner/repo before querying GitHub', async () => {
    const fetchWorkItems = vi.fn(async (repoId: string) => [
      makePr(repoId, 'acme', 'monorepo', 42, '2026-12-10T06:00:00Z')
    ])
    const state = {
      repos: [
        makeRepo('repo-main', '/ws/monorepo', 'acme', 'monorepo'),
        makeRepo('repo-wt1', '/ws/monorepo-wt1', 'acme', 'monorepo'),
        makeRepo('repo-wt2', '/ws/monorepo-wt2', 'acme', 'monorepo')
      ],
      workItemsCache: {},
      getCachedWorkItems: () => null,
      fetchWorkItems
    } as unknown as AppState

    const actions = createWorkItemAggregateActions(() => state)
    const result = await actions.fetchWorkItemsAcrossRepos(
      [
        { repoId: 'repo-main', path: '/ws/monorepo' },
        { repoId: 'repo-wt1', path: '/ws/monorepo-wt1' },
        { repoId: 'repo-wt2', path: '/ws/monorepo-wt2' }
      ],
      20,
      50,
      'is:pr is:open'
    )

    expect(fetchWorkItems).toHaveBeenCalledTimes(1)
    expect(fetchWorkItems).toHaveBeenCalledWith('repo-main', '/ws/monorepo', 20, 'is:pr is:open', {
      sourceContext: undefined
    })
    expect(result?.items).toHaveLength(1)
    expect(result?.items[0].number).toBe(42)
  })

  it('emits incremental progress for fast repos immediately and times out a hanging repo cleanly', async () => {
    vi.useFakeTimers()
    const progressSnapshots: { count: number; completed: number; total: number }[] = []

    const fetchWorkItems = vi.fn((repoId: string) => {
      if (repoId === 'repo-hang') {
        return new Promise<readonly GitHubWorkItem[] | undefined>(() => {
          // Intentionally never settles to verify per-repo timeout isolation.
        })
      }
      return Promise.resolve([
        makePr(repoId, 'acme', repoId, repoId === 'repo-fast-1' ? 10 : 11, '2026-12-10T07:00:00Z')
      ])
    })

    const state = {
      repos: [
        makeRepo('repo-fast-1', '/ws/fast-1', 'acme', 'fast-1'),
        makeRepo('repo-fast-2', '/ws/fast-2', 'acme', 'fast-2'),
        makeRepo('repo-hang', '/ws/hang', 'acme', 'hang')
      ],
      workItemsCache: {},
      getCachedWorkItems: () => null,
      fetchWorkItems
    } as unknown as AppState

    const actions = createWorkItemAggregateActions(() => state)
    const resultPromise = actions.fetchWorkItemsAcrossRepos(
      [
        { repoId: 'repo-fast-1', path: '/ws/fast-1' },
        { repoId: 'repo-fast-2', path: '/ws/fast-2' },
        { repoId: 'repo-hang', path: '/ws/hang' }
      ],
      20,
      50,
      'is:pr is:open',
      {
        perRepoTimeoutMs: 500,
        onProgress: (partial) => {
          progressSnapshots.push({
            count: partial.items.length,
            completed: partial.completedCount,
            total: partial.totalCount
          })
        }
      }
    )

    // Flush microtasks before the 500ms timeout fires: fast repos must emit immediately.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(progressSnapshots.length).toBeGreaterThanOrEqual(1)
    expect(progressSnapshots.at(-1)).toEqual({ count: 2, completed: 2, total: 3 })

    await vi.advanceTimersByTimeAsync(500)
    const finalResult = await resultPromise
    expect(finalResult?.items).toHaveLength(2)
    expect(finalResult?.failedCount).toBe(1)
    expect(finalResult?.githubUnavailable).toBe(false)
  })

  it('persists bounded SWR work-item cache and snapshots with TTL expiry and LRU eviction', () => {
    const now = 1_700_000_000_000
    const cache: Record<string, { data: readonly GitHubWorkItem[]; fetchedAt: number }> = {}
    for (let i = 0; i < WORK_ITEMS_SWR_MAX_ENTRIES + 8; i += 1) {
      cache[`repo-${i}::20::is:pr is:open`] = {
        data: [makePr(`repo-${i}`, 'acme', `r-${i}`, i + 1, '2026-12-10T06:00:00Z')],
        fetchedAt: now - i * 1000
      }
    }
    cache['expired-repo::20::is:pr is:open'] = {
      data: [makePr('expired-repo', 'acme', 'old', 999, '2026-01-01T00:00:00Z')],
      fetchedAt: now - WORK_ITEMS_SWR_TTL_MS - 1
    }

    savePersistedWorkItemsCache(cache, now)
    const hydrated = loadPersistedWorkItemsCache(now)

    expect(Object.keys(hydrated)).toHaveLength(WORK_ITEMS_SWR_MAX_ENTRIES)
    expect(hydrated['expired-repo::20::is:pr is:open']).toBeUndefined()
    expect(hydrated['repo-0::20::is:pr is:open']?.data).toHaveLength(1)

    writeWorkItemsSwrSnapshot(
      ['repo-a', 'repo-b'],
      'is:pr is:open',
      [
        makePr('repo-a', 'acme', 'a', 1, '2026-12-10T06:00:00Z'),
        makePr('repo-b', 'acme', 'b', 2, '2026-12-10T05:00:00Z')
      ],
      now
    )
    const hit = readWorkItemsSwrSnapshot(['repo-b', 'repo-a'], 'is:pr is:open', now + 1000)
    expect(hit?.items.map((item) => item.number)).toEqual([1, 2])
    expect(
      readWorkItemsSwrSnapshot(['repo-a', 'repo-b'], 'is:pr is:open', now + WORK_ITEMS_SWR_TTL_MS)
    ).toBeNull()
  })
})
