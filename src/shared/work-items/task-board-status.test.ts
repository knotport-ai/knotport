import { expect, it } from 'vitest'
import {
  deriveTaskBoardColumn,
  taskBoardDropVerdict,
  TASK_BOARD_COLUMN_IDS,
  type TaskBoardStatusInput
} from './task-board-status'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const base: TaskBoardStatusInput = {
  kind: 'issue',
  state: 'open',
  providerStateType: null,
  updatedAt: '2026-12-10T12:00:00Z',
  viewerReviewRequested: false,
  workspaceAgent: null
}
const column = (patch: Partial<TaskBoardStatusInput>) =>
  deriveTaskBoardColumn({ ...base, ...patch }, NOW)

it('maps task state to the documented column, first rule wins', () => {
  expect(column({})).toBe('todo')
  expect(column({ providerStateType: 'unstarted' })).toBe('todo')
  expect(column({ providerStateType: 'started' })).toBe('in-progress')
  expect(column({ workspaceAgent: 'idle' })).toBe('in-progress')
  expect(column({ workspaceAgent: 'working' })).toBe('in-progress')
  expect(column({ workspaceAgent: 'failed' })).toBe('in-progress')
  expect(column({ workspaceAgent: 'waiting' })).toBe('needs-you')
  expect(column({ kind: 'pr', state: 'draft' })).toBe('in-progress')
  expect(column({ kind: 'pr', state: 'draft', viewerReviewRequested: true })).toBe('in-progress')
  expect(column({ kind: 'pr' })).toBe('in-review')
  expect(column({ kind: 'pr', workspaceAgent: 'working' })).toBe('in-review')
  expect(column({ kind: 'pr', viewerReviewRequested: true })).toBe('needs-you')
  expect(column({ kind: 'pr', workspaceAgent: 'waiting' })).toBe('needs-you')
  // Finished work outranks an agent that still waits in its old workspace.
  expect(column({ state: 'closed', workspaceAgent: 'waiting' })).toBe('done')
  expect(column({ kind: 'pr', state: 'merged' })).toBe('done')
  expect(column({ providerStateType: 'canceled' })).toBe('done')
  expect(column({ providerStateType: 'completed' })).toBe('done')
})

it('keeps finished tasks for 7 days only', () => {
  expect(column({ state: 'closed', updatedAt: '2026-12-04T12:00:00Z' })).toBe('done')
  expect(column({ state: 'closed', updatedAt: '2026-12-04T11:59:59Z' })).toBeNull()
  expect(column({ kind: 'pr', state: 'merged', updatedAt: 'not a date' })).toBeNull()
})

it('lets a drag start work only from Todo into In progress', () => {
  for (const from of TASK_BOARD_COLUMN_IDS) {
    for (const to of TASK_BOARD_COLUMN_IDS) {
      const verdict = taskBoardDropVerdict(from, to)
      if (from === to) {
        expect(verdict).toEqual({ kind: 'none' })
      } else if (from === 'todo' && to === 'in-progress') {
        expect(verdict).toEqual({ kind: 'start' })
      } else {
        expect(verdict).toEqual({ kind: 'refuse', reason: 'derived-column' })
      }
    }
  }
})
