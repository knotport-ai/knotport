// How the Tasks board loads: each source reads open work and Done separately, every read reports on its own,
// and only the columns a read still has nothing for hold skeleton cards.
import type { TaskBoardColumnId } from './task-board-status'

/**
 * One read: `waiting` has nothing to show yet; `cached` shows the store's last answer while a fresh one is
 * outstanding; `answered` and `failed` have settled (a failed read keeps whatever it already showed).
 */
export type TaskBoardReadState = 'waiting' | 'cached' | 'answered' | 'failed'

export type TaskBoardSourceLoad = { open: TaskBoardReadState; done: TaskBoardReadState }

export const TASK_BOARD_OPEN_COLUMNS: readonly TaskBoardColumnId[] = [
  'todo',
  'in-progress',
  'needs-you',
  'in-review'
]

export const TASK_BOARD_LOAD_WAITING: TaskBoardSourceLoad = { open: 'waiting', done: 'waiting' }
export const TASK_BOARD_LOAD_SETTLED: TaskBoardSourceLoad = { open: 'answered', done: 'answered' }

const RANK: Record<TaskBoardReadState, number> = { answered: 0, failed: 1, cached: 2, waiting: 3 }

/** Several reads as one: waiting while any has nothing, then cached while any refreshes, then failed. */
export function combineTaskBoardReads(states: Iterable<TaskBoardReadState>): TaskBoardReadState {
  let combined: TaskBoardReadState = 'answered'
  for (const state of states) {
    if (RANK[state] > RANK[combined]) {
      combined = state
    }
  }
  return combined
}

/**
 * The columns that hold skeleton cards: those some source has nothing for yet. Cached, answered and failed
 * reads hold none, so one slow source never hides another's cards and a column says it is empty only once
 * every read that feeds it has settled.
 */
export function taskBoardPendingColumns(
  loads: readonly TaskBoardSourceLoad[]
): ReadonlySet<TaskBoardColumnId> {
  const pending = new Set<TaskBoardColumnId>()
  for (const load of loads) {
    if (load.open === 'waiting') {
      for (const id of TASK_BOARD_OPEN_COLUMNS) {
        pending.add(id)
      }
    }
    if (load.done === 'waiting') {
      pending.add('done')
    }
  }
  return pending
}

/** Some source shows cached rows while its fresh answer is outstanding. */
export function taskBoardRefreshing(loads: readonly TaskBoardSourceLoad[]): boolean {
  return loads.some((load) => load.open === 'cached' || load.done === 'cached')
}

/** Starts every read at once and reports each as it settles, so a read that never answers holds none back. */
export function settleEachTaskBoardRead<T>(
  reads: readonly Promise<T>[],
  onSettled: (index: number, outcome: PromiseSettledResult<T>) => void
): Promise<void> {
  return Promise.all(
    reads.map((read, index) =>
      read.then(
        (value) => onSettled(index, { status: 'fulfilled', value }),
        (reason: unknown) => onSettled(index, { status: 'rejected', reason })
      )
    )
  ).then(() => undefined)
}
