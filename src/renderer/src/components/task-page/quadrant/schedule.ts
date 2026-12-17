import type { TaskBoardProvider } from '../board/task-board-items'

/** Normalized Cartesian coordinates. Higher means more urgent, further right starts sooner. */
export type QuadrantCoord = {
  x: number
  y: number
}

export const quadrants = {
  1: ['Do Now', 'Critical Path'],
  2: ['Unblock', 'Needs You'],
  3: ['Quick Wins', 'Concurrent'],
  4: ['Defer', 'Off-Peak']
} as const

export type Quadrant = keyof typeof quadrants

export type TaskGuard = {
  key: string
  provider: TaskBoardProvider
  tier: 'L1' | 'L2' | 'L3'
  after: readonly string[]
  /** Repository-qualified paths, including the host. */
  writes: readonly string[]
  runMinutes: number
  coord: QuadrantCoord
  priority: number
  scheduledAt: number
  quadrant: Quadrant
}

export function quadrantOf({ x, y }: QuadrantCoord): Quadrant {
  if (y >= 0.5) {
    return x >= 0.5 ? 1 : 2
  }
  return x >= 0.5 ? 3 : 4
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

export function moveBy(
  origin: QuadrantCoord,
  dx: number,
  dy: number,
  width: number,
  height: number
): QuadrantCoord {
  return { x: clamp(origin.x + dx / width), y: clamp(origin.y - dy / height) }
}

export function schedule(coord: QuadrantCoord, now: number) {
  const priority = Math.round(coord.y * 100)
  const queueMinutes = Math.round((1 - coord.x) * 40 + (100 - priority) / 10)
  return { coord, priority, scheduledAt: now + queueMinutes * 60_000, quadrant: quadrantOf(coord) }
}

export function estimate(guard: TaskGuard, now: number, yielded: boolean) {
  const wait = Math.max(0, Math.ceil((guard.scheduledAt - now) / 60_000))
  const minutes = Math.max(0, Math.ceil((guard.scheduledAt - now) / 60_000 + guard.runMinutes))
  const label = yielded
    ? 'Yielded'
    : guard.quadrant === 2
      ? 'Needs you'
      : guard.quadrant === 4
        ? 'Off-peak'
        : minutes
          ? `~${minutes}m`
          : 'Due'
  return { label, minutes, wait, run: minutes - wait }
}

export type TaskEdge = {
  from: string
  to: string
  conflict?: string
}

export function taskEdges(guards: readonly TaskGuard[]): TaskEdge[] {
  const keys = new Set(guards.map((guard) => guard.key))
  const edges: TaskEdge[] = []
  const writers = new Map<string, string[]>()
  for (const guard of guards) {
    for (const from of guard.after) {
      if (keys.has(from)) {
        edges.push({ from, to: guard.key })
      }
    }
    const overlaps = new Set<string>()
    for (const path of new Set(guard.writes)) {
      const previous = writers.get(path) ?? []
      for (const from of previous) {
        if (!overlaps.has(from)) {
          edges.push({ from, to: guard.key, conflict: path })
        }
        overlaps.add(from)
      }
      previous.push(guard.key)
      writers.set(path, previous)
    }
  }
  return edges
}
