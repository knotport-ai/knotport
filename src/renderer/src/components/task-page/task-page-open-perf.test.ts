import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveInitialTaskPageResumeSnapshot } from './task-page-initial-resume'
import {
  resetTaskPagePreflightTtlForTests,
  shouldRefreshTaskPagePreflight,
  TASK_PAGE_PREFLIGHT_TTL_MS
} from './task-page-preflight-ttl'
import {
  createPRCheckPatchBatcher,
  type QueuedPRCheckPatch
} from './github/pull-requests/pr-check-patch-batcher'
import {
  beginTasksOpenTrace,
  markTasksOpenChunkLoaded,
  markTasksOpenFirstCachedRow,
  markTasksOpenMounted,
  markTasksOpenNetworkSettled,
  markTasksOpenPRChecksHydrated,
  recordGitHubRendererSpan,
  resetTasksOpenTraceForTests
} from './task-page-open-trace'
import type { LinearIssueViewResumeState } from '../../../../shared/linear/issue-view-resume-state'
import type { RendererTraceSpanPayload } from '../../../../shared/diagnostics/renderer-trace-span'

const SAMPLE_LINEAR_VIEW: LinearIssueViewResumeState = {
  viewMode: 'board',
  groupBy: 'priority',
  orderBy: 'updated',
  displayProperties: ['state', 'priority'],
  teamPropertyTouched: true,
  filtersByWorkspaceId: {}
}

describe('resolveInitialTaskPageResumeSnapshot', () => {
  it('initializes resume state synchronously when persisted UI and settings are ready', () => {
    const snapshot = resolveInitialTaskPageResumeSnapshot({
      persistedUIReady: true,
      settings: { defaultTaskViewPreset: 'prs' },
      taskResumeState: {
        githubMode: 'project',
        githubItemsPreset: null,
        githubItemsQuery: 'is:pr author:@me',
        linearMode: 'projects',
        linearQuery: 'auth bug'
      },
      fallbackTaskPreset: 'prs',
      fallbackTaskQuery: 'is:pr is:open',
      loadLinearView: () => SAMPLE_LINEAR_VIEW
    })

    expect(snapshot.appliedSynchronously).toBe(true)
    expect(snapshot.githubMode).toBe('project')
    expect(snapshot.activeTaskPreset).toBeNull()
    expect(snapshot.githubItemsQuery).toBe('is:pr author:@me')
    expect(snapshot.linearMode).toBe('projects')
    expect(snapshot.linearQuery).toBe('auth bug')
    expect(snapshot.linearIssueView).toEqual(SAMPLE_LINEAR_VIEW)
  })

  it('defers resume application when persisted UI or settings are not yet ready', () => {
    const snapshot = resolveInitialTaskPageResumeSnapshot({
      persistedUIReady: false,
      settings: null,
      taskResumeState: {
        githubMode: 'project',
        githubItemsPreset: null,
        githubItemsQuery: 'is:pr author:@me'
      },
      fallbackTaskPreset: 'prs',
      fallbackTaskQuery: 'is:pr is:open',
      loadLinearView: () => SAMPLE_LINEAR_VIEW
    })

    expect(snapshot.appliedSynchronously).toBe(false)
    expect(snapshot.githubMode).toBe('items')
    expect(snapshot.activeTaskPreset).toBe('prs')
    expect(snapshot.githubItemsQuery).toBe('is:pr is:open')
  })
})

describe('shouldRefreshTaskPagePreflight', () => {
  beforeEach(() => {
    resetTaskPagePreflightTtlForTests()
  })

  it('gates repeated refreshes for the same context within the TTL window', () => {
    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'local',
        preflightStatusCurrent: true,
        preflightStatusChecked: true,
        now: 10_000
      })
    ).toBe(true)

    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'local',
        preflightStatusCurrent: true,
        preflightStatusChecked: true,
        now: 10_000 + TASK_PAGE_PREFLIGHT_TTL_MS - 1
      })
    ).toBe(false)

    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'local',
        preflightStatusCurrent: true,
        preflightStatusChecked: true,
        now: 10_000 + TASK_PAGE_PREFLIGHT_TTL_MS
      })
    ).toBe(true)
  })

  it('refreshes immediately when context changes or preflight is unchecked', () => {
    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'local',
        preflightStatusCurrent: true,
        preflightStatusChecked: true,
        now: 1_000
      })
    ).toBe(true)

    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'env:remote-1',
        preflightStatusCurrent: true,
        preflightStatusChecked: true,
        now: 1_500
      })
    ).toBe(true)

    expect(
      shouldRefreshTaskPagePreflight({
        contextKey: 'local',
        preflightStatusCurrent: false,
        preflightStatusChecked: false,
        now: 1_600
      })
    ).toBe(true)
  })
})

describe('createPRCheckPatchBatcher', () => {
  it('coalesces multiple PR check patches into a single frame batch and deduplicates by item', () => {
    const appliedBatches: (readonly QueuedPRCheckPatch[])[] = []
    let scheduledCallback: (() => void) | null = null
    let cancelled = false

    const batcher = createPRCheckPatchBatcher(
      (batch) => {
        appliedBatches.push(batch)
      },
      (callback) => {
        scheduledCallback = callback
        return {
          cancel: () => {
            cancelled = true
            scheduledCallback = null
          }
        }
      }
    )

    batcher.enqueue({
      itemKey: { id: 'pr-1', repoId: 'repo-a' },
      patch: {
        checksSummary: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1, neutral: 0 }
      }
    })
    batcher.enqueue({
      itemKey: { id: 'pr-2', repoId: 'repo-a' },
      patch: {
        checksSummary: { state: 'success', total: 3, passed: 3, failed: 0, pending: 0, neutral: 0 }
      }
    })
    batcher.enqueue({
      itemKey: { id: 'pr-1', repoId: 'repo-a' },
      patch: {
        checksSummary: { state: 'success', total: 2, passed: 2, failed: 0, pending: 0, neutral: 0 }
      }
    })

    expect(appliedBatches).toHaveLength(0)
    expect(scheduledCallback).not.toBeNull()

    scheduledCallback!()

    expect(appliedBatches).toHaveLength(1)
    expect(appliedBatches[0]).toHaveLength(2)
    expect(appliedBatches[0][0].itemKey.id).toBe('pr-1')
    expect(appliedBatches[0][0].patch.checksSummary?.state).toBe('success')
    expect(appliedBatches[0][1].itemKey.id).toBe('pr-2')

    batcher.enqueue({
      itemKey: { id: 'pr-3', repoId: 'repo-a' },
      patch: {
        checksSummary: { state: 'failure', total: 1, passed: 0, failed: 1, pending: 0, neutral: 0 }
      }
    })
    batcher.cancel()
    expect(cancelled).toBe(true)
    expect(appliedBatches).toHaveLength(1)
  })
})

describe('tasks.open trace span emission', () => {
  const recordedSpans: RendererTraceSpanPayload[] = []

  beforeEach(() => {
    recordedSpans.length = 0
    resetTasksOpenTraceForTests()
    vi.stubGlobal('window', {
      api: {
        diagnostics: {
          recordTraceSpan: vi.fn((payload: RendererTraceSpanPayload) => {
            recordedSpans.push(payload)
            return Promise.resolve()
          })
        }
      }
    })
  })

  afterEach(() => {
    resetTasksOpenTraceForTests()
    vi.unstubAllGlobals()
  })

  it('emits a complete tasks.open span across all cold-open phases', () => {
    beginTasksOpenTrace({ warm: false, repoCount: 3, source: 'github' })
    markTasksOpenChunkLoaded({ prefetched: true })
    markTasksOpenMounted({ warm: false, repoCount: 3 })
    markTasksOpenFirstCachedRow({ cachedRowCount: 12, repoCount: 3, cacheHit: true })
    markTasksOpenNetworkSettled({
      rowCount: 15,
      repoCount: 3,
      cacheHit: true,
      expectPRChecks: true
    })
    expect(recordedSpans).toHaveLength(0)

    markTasksOpenPRChecksHydrated({ hydratedCount: 6 })

    expect(recordedSpans).toHaveLength(1)
    const span = recordedSpans[0]
    expect(span.name).toBe('tasks.open')
    expect(span.attributes?.warmSwitch).toBe(false)
    expect(span.attributes?.chunkPrefetched).toBe(true)
    expect(span.attributes?.repoCount).toBe(3)
    expect(span.attributes?.cachedRowCount).toBe(12)
    expect(span.attributes?.networkRowCount).toBe(15)
    expect(span.attributes?.prChecksHydratedCount).toBe(6)
    expect(span.attributes?.flushReason).toBe('pr_checks_hydrated')
    expect(span.events?.map((event) => event.name)).toEqual([
      'tasks.open.click',
      'tasks.open.chunk',
      'tasks.open.mount',
      'tasks.open.first_cached_row',
      'tasks.open.network_settled',
      'tasks.open.pr_checks_hydrated'
    ])
  })

  it('flushes immediately on warm-kept view reactivation and records GitHub cache-hit spans', () => {
    markTasksOpenChunkLoaded({ prefetched: true })
    beginTasksOpenTrace({ warm: true, repoCount: 2, source: 'github' })
    markTasksOpenMounted({ warm: true, repoCount: 2, cachedRowCount: 10 })

    expect(recordedSpans).toHaveLength(1)
    expect(recordedSpans[0].attributes?.warmSwitch).toBe(true)
    expect(recordedSpans[0].attributes?.flushReason).toBe('warm_visible')

    recordGitHubRendererSpan('github.listWorkItems', 1.5, {
      repoCount: 2,
      cacheHit: true,
      itemCount: 10
    })
    expect(recordedSpans).toHaveLength(2)
    expect(recordedSpans[1].name).toBe('github.listWorkItems')
    expect(recordedSpans[1].attributes).toEqual({
      repoCount: 2,
      cacheHit: true,
      itemCount: 10
    })
  })
})
