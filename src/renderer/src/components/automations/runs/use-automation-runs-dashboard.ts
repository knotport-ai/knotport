import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AutomationAuthorityRef } from '../../../../../shared/automations/ownership/automation-owner-ref'
import { ownerKey } from '../../../../../shared/automations/ownership/automation-owner-key'
import {
  capturedAutomationOwner,
  capturedAutomationOwnerKey
} from '../hosts/automation-captured-owner'
import {
  getAutomationHostTargetKey,
  listAutomationRunsForTarget,
  type AutomationHostTarget
} from '../hosts/automation-host-client'
import type { AutomationListRow } from '../listing/automation-list-row-identity'
import {
  dispatchAutomationRunHistoryPage,
  type AutomationDispatchContext
} from '../hosts/automation-row-action-dispatch'
import { AUTOMATIONS_CHANGED_EVENT } from '../events/automations-changed-window-event'
import {
  buildAutomationRunsDashboardEntries,
  getAutomationRunsScope,
  projectAutomationRunsDashboardRun,
  type AutomationRunsDashboardRun,
  type AutomationRunsDashboardFailure
} from './automation-runs-dashboard-model'

const FETCH_CONCURRENCY = 4
// Fetch the persistence bound of 100 final runs per automation to keep summary cards complete without another scan.
const RUNS_PAGE_SIZE = 100
const RUNS_DASHBOARD_CACHE_TTL_MS = 30_000
const MAX_CACHED_DASHBOARD_QUERIES = 8

type DashboardState = {
  entries: ReturnType<typeof buildAutomationRunsDashboardEntries>
  failures: AutomationRunsDashboardFailure[]
  loading: boolean
  nextCursors: ReadonlyMap<string, string>
  hasMore: boolean
  loadMore: () => void
}

type CachedDashboardSnapshot = {
  entries: ReturnType<typeof buildAutomationRunsDashboardEntries>
  failures: AutomationRunsDashboardFailure[]
  nextCursors: ReadonlyMap<string, string>
  hasMore: boolean
  fetchedAt: number
  reloadToken: number
}

const dashboardCache = new Map<string, CachedDashboardSnapshot>()
let subscribedRunsInvalidation = false

function ensureRunsDashboardInvalidation(): void {
  if (subscribedRunsInvalidation || typeof window === 'undefined') {
    return
  }
  subscribedRunsInvalidation = true
  window.addEventListener(AUTOMATIONS_CHANGED_EVENT, () => {
    for (const snapshot of dashboardCache.values()) {
      snapshot.fetchedAt = 0
    }
  })
}

function rememberDashboardSnapshot(queryKey: string, snapshot: CachedDashboardSnapshot): void {
  ensureRunsDashboardInvalidation()
  dashboardCache.delete(queryKey)
  dashboardCache.set(queryKey, snapshot)
  while (dashboardCache.size > MAX_CACHED_DASHBOARD_QUERIES) {
    const oldest = dashboardCache.keys().next()
    if (oldest.done) {
      break
    }
    dashboardCache.delete(oldest.value)
  }
}

/** Test seam: clears persistent Runs dashboard SWR cache between test cases. */
export function resetAutomationRunsDashboardCache(): void {
  dashboardCache.clear()
}

const EMPTY_STATE: DashboardState = {
  entries: [],
  failures: [],
  loading: false,
  nextCursors: new Map(),
  hasMore: false,
  loadMore: () => undefined
}

export function useAutomationRunsDashboard({
  enabled,
  rows,
  context,
  legacyTarget,
  authorityForRow,
  reloadToken
}: {
  enabled: boolean
  rows: readonly AutomationListRow[]
  context: AutomationDispatchContext
  legacyTarget: (row: AutomationListRow) => AutomationHostTarget | null
  authorityForRow: (row: AutomationListRow) => AutomationAuthorityRef
  reloadToken: number
}): DashboardState {
  const inputRef = useRef({ rows, context, legacyTarget, authorityForRow })
  useEffect(() => {
    inputRef.current = { rows, context, legacyTarget, authorityForRow }
  }, [authorityForRow, context, legacyTarget, rows])
  // Key the full request: pairing revisions and uncaptured fallback-target changes invalidate existing entries/cursors.
  const queryKey = useMemo(
    () =>
      rows
        .map((row) =>
          [
            row.key,
            row.automation.updatedAt,
            capturedAutomationOwnerKey(capturedAutomationOwner(context.capturedOwners, row.key)),
            ownerKey({ authority: authorityForRow(row), selector: { kind: 'self' } }),
            getAutomationHostTargetKey(legacyTarget(row) ?? { kind: 'local' })
          ].join(':')
        )
        .join('|'),
    [authorityForRow, context.capturedOwners, legacyTarget, rows]
  )
  const [state, setState] = useState<DashboardState>(() => {
    const cached = dashboardCache.get(queryKey)
    return cached ? { ...cached, loading: false, loadMore: () => undefined } : EMPTY_STATE
  })
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  }, [state])
  const [loadMoreToken, setLoadMoreToken] = useState(0)
  const loadMore = useCallback(() => setLoadMoreToken((token) => token + 1), [])
  // Clear disabled-session generations so re-entry never reuses old load-more cursors.
  const generationRef = useRef<{
    queryKey: string
    reloadToken: number
    loadMoreToken: number
  } | null>(null)

  useEffect(() => {
    if (!enabled) {
      generationRef.current = null
      return
    }
    const input = inputRef.current
    let cancelled = false
    const previous = generationRef.current
    const loadingMore =
      previous !== null &&
      previous.queryKey === queryKey &&
      previous.reloadToken === reloadToken &&
      previous.loadMoreToken !== loadMoreToken &&
      stateRef.current.entries.length > 0
    generationRef.current = { queryKey, reloadToken, loadMoreToken }
    const cached = !loadingMore ? dashboardCache.get(queryKey) : undefined
    if (
      cached &&
      cached.reloadToken === reloadToken &&
      Date.now() - cached.fetchedAt < RUNS_DASHBOARD_CACHE_TTL_MS
    ) {
      setState({
        entries: cached.entries,
        failures: cached.failures,
        loading: false,
        nextCursors: cached.nextCursors,
        hasMore: cached.hasMore,
        loadMore
      })
      return
    }
    const runsByRowKey = new Map<string, AutomationRunsDashboardRun[]>()
    if (loadingMore) {
      for (const entry of stateRef.current.entries) {
        const current = runsByRowKey.get(entry.row.key) ?? []
        current.push(entry.run)
        runsByRowKey.set(entry.row.key, current)
      }
    }
    const nextCursors = new Map<string, string>()
    setState((current) => {
      if (loadingMore) {
        return { ...current, loading: true, loadMore }
      }
      if (cached) {
        return { ...cached, loading: true, loadMore }
      }
      if (current.entries.length > 0) {
        return { ...current, loading: true, loadMore }
      }
      return { ...EMPTY_STATE, loading: true, loadMore }
    })
    const failures: AutomationRunsDashboardFailure[] = loadingMore
      ? [...stateRef.current.failures]
      : []
    let nextIndex = 0
    const fetchNext = async (): Promise<void> => {
      while (!cancelled && nextIndex < input.rows.length) {
        const row = input.rows[nextIndex++]
        const cursor = loadingMore ? stateRef.current.nextCursors.get(row.key) : undefined
        if (loadingMore && !cursor) {
          continue
        }
        const result = await dispatchAutomationRunHistoryPage(
          input.context,
          { rowKey: row.key, automationId: row.automation.id },
          { limit: RUNS_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
          async () => ({
            runs: await listAutomationRunsForTarget(
              input.legacyTarget(row) ?? { kind: 'local' },
              row.automation.id
            ),
            nextCursor: null
          }),
          input.authorityForRow(row)
        )
        if (result.ok) {
          const current = runsByRowKey.get(row.key) ?? []
          const seen = new Set(current.map((run) => run.id))
          runsByRowKey.set(row.key, [
            ...current,
            ...result.value.runs
              .filter((run) => !seen.has(run.id))
              .map(projectAutomationRunsDashboardRun)
          ])
          if (result.value.nextCursor) {
            nextCursors.set(row.key, result.value.nextCursor)
          }
        } else {
          // Retain cursors on failed pages so remaining history stays reachable through Load more.
          if (cursor) {
            nextCursors.set(row.key, cursor)
          }
          failures.push({ row, scope: getAutomationRunsScope(row), notice: result.notice })
        }
      }
    }
    void Promise.all(
      Array.from({ length: Math.min(FETCH_CONCURRENCY, input.rows.length) }, fetchNext)
    ).then(() => {
      if (!cancelled) {
        const entries = buildAutomationRunsDashboardEntries(input.rows, runsByRowKey)
        const hasMore = nextCursors.size > 0
        rememberDashboardSnapshot(queryKey, {
          entries,
          failures,
          nextCursors,
          hasMore,
          fetchedAt: Date.now(),
          reloadToken
        })
        setState({
          entries,
          failures,
          loading: false,
          nextCursors,
          hasMore,
          loadMore
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [enabled, loadMore, loadMoreToken, queryKey, reloadToken])

  const currentEntries = useMemo(() => {
    const runsByRowKey = new Map<string, AutomationRunsDashboardRun[]>()
    for (const entry of state.entries) {
      const runs = runsByRowKey.get(entry.row.key) ?? []
      runs.push(entry.run)
      runsByRowKey.set(entry.row.key, runs)
    }
    return buildAutomationRunsDashboardEntries(rows, runsByRowKey)
  }, [rows, state.entries])
  const currentFailures = useMemo(() => {
    const rowsByKey = new Map(rows.map((row) => [row.key, row]))
    return state.failures.map((failure) => ({
      ...failure,
      row: rowsByKey.get(failure.row.key) ?? failure.row
    }))
  }, [rows, state.failures])
  return enabled
    ? { ...state, entries: currentEntries, failures: currentFailures, loadMore }
    : { ...EMPTY_STATE, loadMore }
}
