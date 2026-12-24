import type { MemorySnapshot } from '../../../../../shared/diagnostics/process-stats-types'

const MAX_POINTS = 24

/** The app's and its workspaces' recent memory added together, oldest first; the lists end at the same moment. */
export function memoryTrend(
  snapshot: Pick<MemorySnapshot, 'app' | 'worktrees'>,
  maxPoints = MAX_POINTS
): number[] {
  const histories = [
    snapshot.app.history,
    ...snapshot.worktrees.map((worktree) => worktree.history)
  ]
  const length = Math.min(maxPoints, snapshot.app.history.length)
  return Array.from({ length }, (_, index) => {
    const fromEnd = length - index
    return histories.reduce((sum, history) => sum + (history[history.length - fromEnd] ?? 0), 0)
  })
}

/** A polyline through the values; a steady series is a level line rather than noise blown up to full height. */
export function trendPoints(values: readonly number[], width: number, height: number): string {
  if (values.length < 2) {
    return ''
  }
  const max = Math.max(...values)
  const min = Math.min(...values)
  // At least 4% of the value spans the height, so small jitter stays small.
  const span = Math.max(max - min, max * 0.04, 1)
  const middle = (max + min) / 2
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width
      const y = height / 2 - ((value - middle) / span) * (height - 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}
