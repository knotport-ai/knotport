import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { TaskBoardProvider } from '../board/task-board-items'

/** Normalized Cartesian coordinates. Higher means more urgent, further right starts sooner. */
export type QuadrantCoord = {
  x: number
  y: number
}

export type Quadrant = 1 | 2 | 3 | 4

export function quadrantLabels(t: Translate) {
  return {
    1: [t('taskQuadrant.doNow', 'Do Now'), t('taskQuadrant.critical', 'Critical Path')],
    2: [t('taskQuadrant.unblock', 'Unblock'), t('taskQuadrant.needsYouTitle', 'Needs You')],
    3: [t('taskQuadrant.quickWins', 'Quick Wins'), t('taskQuadrant.concurrent', 'Concurrent')],
    4: [t('taskQuadrant.defer', 'Defer'), t('taskQuadrant.offPeakTitle', 'Off-Peak')]
  } as const
}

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

export function remainingTime(t: Translate, minutes: number) {
  if (!minutes) {
    return t('taskQuadrant.due', 'Due')
  }
  // Past an hour and a half, minutes stop reading at a glance.
  return minutes >= 90
    ? t('taskQuadrant.hours', '~{{hours}}h', { hours: Math.round(minutes / 60) })
    : t('taskQuadrant.minutes', '~{{minutes}}m', { minutes })
}

export function estimate(
  guard: TaskGuard,
  now: number,
  yielded: boolean,
  t: Translate = translate
) {
  const wait = Math.max(0, Math.ceil((guard.scheduledAt - now) / 60_000))
  const minutes = Math.max(0, Math.ceil((guard.scheduledAt - now) / 60_000 + guard.runMinutes))
  const label = yielded
    ? t('taskQuadrant.yielded', 'Yielded')
    : guard.quadrant === 2
      ? t('taskQuadrant.needsYou', 'Needs you')
      : guard.quadrant === 4
        ? t('taskQuadrant.offPeak', 'Off-peak')
        : remainingTime(t, minutes)
  return { label, minutes, wait, run: minutes - wait }
}

export type TaskEdge = {
  from: string
  to: string
  conflict?: string
  /** Why the scan related the two tasks, when it said. */
  reason?: string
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
