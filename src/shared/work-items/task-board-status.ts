/**
 * Tasks board (workflow view): which column a task belongs in, from data Knotport already holds.
 *
 * Precedence, first match wins:
 * 1. Closed or merged (Linear: completed or canceled) → Done, only while updated in the last 7 days;
 *    older finished tasks leave the board. Provider list rows carry no close time, so the update time
 *    stands in for it (GitHub's Done read also asks for `closed:>=` the window start).
 * 2. A linked workspace whose agent waits for input (WorktreeStatus `permission`) → Needs you.
 * 3. An open, non-draft PR/MR that requests the viewer's review → Needs you.
 * 4. An open, non-draft PR/MR → In review.
 * 5. A linked workspace, whatever its agent is doing → In progress.
 * 6. A draft PR/MR, or a Linear issue in a started state → In progress (work is underway elsewhere).
 * 7. Everything else → Todo.
 */
export const TASK_BOARD_COLUMN_IDS = [
  'todo',
  'in-progress',
  'needs-you',
  'in-review',
  'done'
] as const
export type TaskBoardColumnId = (typeof TASK_BOARD_COLUMN_IDS)[number]

export const TASK_BOARD_DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type TaskBoardAgentState = 'working' | 'waiting' | 'failed' | 'idle'

export type TaskBoardStatusInput = {
  kind: 'issue' | 'pr'
  state: 'open' | 'draft' | 'closed' | 'merged'
  /** Linear workflow state type (`backlog`, `unstarted`, `started`, `completed`, `canceled`, `triage`). */
  providerStateType?: string | null
  updatedAt: string
  viewerReviewRequested: boolean
  /** The linked workspace's agent state; null when no workspace is linked. */
  workspaceAgent: TaskBoardAgentState | null
}

export function isTaskBoardFinished(
  input: Pick<TaskBoardStatusInput, 'state' | 'providerStateType'>
): boolean {
  if (input.state === 'closed' || input.state === 'merged') {
    return true
  }
  return input.providerStateType === 'completed' || input.providerStateType === 'canceled'
}

export function deriveTaskBoardColumn(
  input: TaskBoardStatusInput,
  now: number
): TaskBoardColumnId | null {
  if (isTaskBoardFinished(input)) {
    const updated = Date.parse(input.updatedAt)
    return Number.isFinite(updated) && now - updated <= TASK_BOARD_DONE_WINDOW_MS ? 'done' : null
  }
  if (input.workspaceAgent === 'waiting') {
    return 'needs-you'
  }
  const openPR = input.kind === 'pr' && input.state === 'open'
  if (openPR && input.viewerReviewRequested) {
    return 'needs-you'
  }
  if (openPR) {
    return 'in-review'
  }
  if (input.workspaceAgent !== null) {
    return 'in-progress'
  }
  if (input.kind === 'pr' && input.state === 'draft') {
    return 'in-progress'
  }
  if (input.providerStateType === 'started') {
    return 'in-progress'
  }
  return 'todo'
}

export type TaskBoardDropVerdict =
  | { kind: 'start' }
  | { kind: 'none' }
  | { kind: 'refuse'; reason: 'derived-column' }

/** v1 drag rule: only Todo → In progress does anything (it starts work); other moves snap back. */
export function taskBoardDropVerdict(
  from: TaskBoardColumnId,
  to: TaskBoardColumnId
): TaskBoardDropVerdict {
  if (from === to) {
    return { kind: 'none' }
  }
  if (from === 'todo' && to === 'in-progress') {
    return { kind: 'start' }
  }
  return { kind: 'refuse', reason: 'derived-column' }
}
