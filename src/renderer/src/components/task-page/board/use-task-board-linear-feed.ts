import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LinearIssue } from '../../../../../shared/linear/issue-types'
import { useAppStore } from '@/store/index'
import { consumeLinearIssueRead } from '@/store/slices/linear/linear-issue-read-lifecycle'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  TASK_BOARD_LOAD_SETTLED,
  settleEachTaskBoardRead,
  type TaskBoardReadState
} from '../../../../../shared/work-items/task-board-load'
import {
  dedupeTaskBoardRows,
  type TaskBoardFeedInput,
  type TaskBoardProviderFeed
} from './task-board-feed-input'

const EMPTY_LINEAR: LinearIssue[] = []
const LINEAR_LIMIT = 100

function linearIssuesOf(data: unknown): LinearIssue[] {
  if (!data) {
    return []
  }
  return Array.isArray(data) ? data : ((data as { items?: LinearIssue[] }).items ?? [])
}

type LinearFeedState = {
  key: string
  /** One list per filter: open work, then Done. */
  byFilter: readonly (readonly LinearIssue[])[]
  reads: readonly TaskBoardReadState[]
  error: string | null
}

export function useTaskBoardLinearFeed(
  input: TaskBoardFeedInput,
  selected: boolean,
  active: boolean,
  nonce: number
): TaskBoardProviderFeed<LinearIssue> {
  const enabled = selected && active
  const listLinearIssues = useAppStore((s) => s.listLinearIssues)
  const getCachedLinearIssues = useAppStore((s) => s.getCachedLinearIssues)
  const { tab, linearTaskSourceContext, selectedLinearWorkspaceId, linearAttributeFilter } = input
  const filters = useMemo(
    () => [tab === 'mine' ? ('assigned' as const) : ('all' as const), 'completed' as const],
    [tab]
  )
  const requestKey = JSON.stringify([
    selected,
    filters,
    selectedLinearWorkspaceId,
    linearTaskSourceContext?.hostId ?? null,
    linearAttributeFilter
  ])
  const readCached = useCallback((): LinearFeedState => {
    const cached = filters.map((filter) =>
      getCachedLinearIssues(
        { kind: 'list', filter, limit: LINEAR_LIMIT, attributeFilter: linearAttributeFilter },
        { sourceContext: linearTaskSourceContext, workspaceId: selectedLinearWorkspaceId }
      )
    )
    return {
      key: requestKey,
      byFilter: cached.map(linearIssuesOf),
      reads: cached.map((data) => (data ? 'cached' : 'waiting')),
      error: null
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: requestKey names this read's inputs.
  }, [requestKey, getCachedLinearIssues])
  const [state, setState] = useState<LinearFeedState>(() =>
    selected ? readCached() : { key: requestKey, byFilter: [], reads: [], error: null }
  )
  const lastNonceRef = useRef(nonce)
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
    if (state.key !== requestKey) {
      setState(readCached())
    } else if (force) {
      setState((prev) => ({ ...prev, reads: filters.map(() => 'cached') }))
    }
    let live = true
    const options = {
      sourceContext: linearTaskSourceContext,
      workspaceId: selectedLinearWorkspaceId,
      ...(force ? { force: true } : {})
    }
    const results: LinearIssue[][] = filters.map(() => [])
    void settleEachTaskBoardRead(
      filters.map((filter, index) =>
        consumeLinearIssueRead(
          listLinearIssues(
            { kind: 'list', filter, limit: LINEAR_LIMIT, attributeFilter: linearAttributeFilter },
            options
          ),
          () => live,
          (data) => {
            results[index] = linearIssuesOf(data)
          }
        )
      ),
      (index, outcome) => {
        if (!live) {
          return
        }
        setState((prev) => {
          if (prev.key !== requestKey) {
            return prev
          }
          const byFilter = filters.map((_, i) =>
            i === index && outcome.status === 'fulfilled' ? results[i] : (prev.byFilter[i] ?? [])
          )
          const reads = filters.map((_, i) =>
            i === index
              ? outcome.status === 'fulfilled'
                ? 'answered'
                : 'failed'
              : (prev.reads[i] ?? 'waiting')
          )
          const error =
            outcome.status === 'rejected' && byFilter.every((rows) => rows.length === 0)
              ? (readIpcErrorDetail(outcome.reason) ?? 'linear')
              : prev.error
          return { ...prev, byFilter, reads, error }
        })
      }
    )
    return () => {
      live = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: requestKey and nonce define a read.
  }, [enabled, requestKey, nonce])
  const current = state.key === requestKey ? state : cachedFallback
  const items = useMemo(
    () =>
      selected && current
        ? dedupeTaskBoardRows(
            current.byFilter.flat(),
            (issue) => `${issue.workspaceId ?? ''}:${issue.id}`
          )
        : EMPTY_LINEAR,
    [selected, current]
  )
  return {
    items,
    load: enabled
      ? { open: current?.reads[0] ?? 'waiting', done: current?.reads[1] ?? 'waiting' }
      : TASK_BOARD_LOAD_SETTLED,
    error: enabled ? (state.key === requestKey ? state.error : null) : null
  }
}
