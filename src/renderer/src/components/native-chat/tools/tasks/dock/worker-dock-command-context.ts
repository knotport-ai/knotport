import { createContext, useContext, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { WorkerDockRowView } from './WorkerDockRow'

/** What a background command row needs from its chat to show its output in place. */
export type WorkerDockCommandScope = {
  sessionId: string
  target: RuntimeClientTarget
  /** Opens the row's full output beside the chat. */
  openFullOutput: (row: WorkerDockRowView, opener: HTMLElement) => void
  /** Hides a finished command's row in this window. */
  clear: (row: WorkerDockRowView) => void
}

export const WorkerDockCommandContext = createContext<WorkerDockCommandScope | null>(null)

export function useWorkerDockCommandScope(): WorkerDockCommandScope | null {
  return useContext(WorkerDockCommandContext)
}

/** Background commands and monitors show their output in place instead of a details dialog. */
export function workerDockRowShowsOutput(
  row: Pick<WorkerDockRowView, 'kind' | 'providerId'>
): boolean {
  return (row.kind === 'command' || row.kind === 'monitor') && Boolean(row.providerId)
}

/** A command row whose run has ended, so its row can be put away. */
export function workerDockCommandSettled(row: Pick<WorkerDockRowView, 'state'>): boolean {
  return row.state === 'idle' || row.state === 'failed' || row.state === 'unexpected'
}

/** The dock card's background commands: one row open in place at a time (pressing it again folds
 *  it), and the finished ones Clear finished puts away. Other rows open as before. */
export function useWorkerDockCommandRows(
  rows: ReadonlyMap<string, WorkerDockRowView>,
  onOpen: (row: WorkerDockRowView, opener: HTMLElement) => void
): {
  expandedId: string | null
  open: (row: WorkerDockRowView, opener: HTMLElement) => void
  clearFinished: ((afterClear: () => void) => { count: number; onClear: () => void }) | null
} {
  const scope = useWorkerDockCommandScope()
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const finished = scope
    ? [...rows.values()].filter(
        (row) => workerDockRowShowsOutput(row) && workerDockCommandSettled(row)
      )
    : []
  // Stable across renders, so the memoized rows keep it.
  const open = useLatestHandler((row: WorkerDockRowView, opener: HTMLElement) => {
    if (scope && workerDockRowShowsOutput(row)) {
      setExpandedId((current) => (current === row.id ? null : row.id))
    } else {
      onOpen(row, opener)
    }
  })
  return {
    expandedId,
    open,
    clearFinished:
      // Like Clear failed: a single finished row has its own Clear.
      scope && finished.length >= 2
        ? (afterClear) => ({
            count: finished.length,
            onClear: () => {
              for (const row of finished) {
                scope.clear(row)
              }
              afterClear()
            }
          })
        : null
  }
}
