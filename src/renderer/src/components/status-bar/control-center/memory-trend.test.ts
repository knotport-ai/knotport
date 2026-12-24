import { expect, it } from 'vitest'
import { memoryTrend, trendPoints } from './memory-trend'

const usage = { cpu: 0, memory: 0 }
const app = (history: number[]) => ({
  ...usage,
  main: usage,
  renderer: usage,
  other: usage,
  history
})
const worktree = (history: number[]) => ({
  ...usage,
  worktreeId: 'w',
  worktreeName: 'w',
  repoId: 'r',
  repoName: 'r',
  sessions: [],
  history
})

it('adds histories up from their shared end, so a workspace opened later joins late', () => {
  expect(memoryTrend({ app: app([1, 2, 3]), worktrees: [worktree([10])] })).toEqual([1, 2, 13])
  expect(memoryTrend({ app: app([1, 2, 3]), worktrees: [worktree([9, 9, 10, 20])] }, 2)).toEqual([
    12, 23
  ])
  expect(memoryTrend({ app: app([]), worktrees: [worktree([5])] })).toEqual([])
})

it('draws nothing for one sample, a level line for a steady series and the full height for a real rise', () => {
  expect(trendPoints([5], 30, 14)).toBe('')
  expect(trendPoints([500, 500, 500], 30, 14)).toBe('0.0,7.0 15.0,7.0 30.0,7.0')
  expect(trendPoints([100, 200], 30, 14)).toBe('0.0,13.0 30.0,1.0')
})
