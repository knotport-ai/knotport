import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { advanceRecovery, initialRecovery, isRecovering, samplePool } from './remediation'
import {
  estimate,
  moveBy,
  quadrantOf,
  remainingTime,
  schedule,
  taskEdges,
  type TaskGuard
} from './schedule'

const minute = 60_000
const critical: TaskGuard = {
  key: 'build',
  provider: 'github',
  tier: 'L3',
  writes: ['desktop/src/build.ts'],
  after: [],
  runMinutes: 10,
  ...schedule({ x: 0.8, y: 0.9 }, 0)
}
const quick: TaskGuard = {
  ...critical,
  key: 'docs',
  tier: 'L1',
  after: ['build'],
  writes: [],
  ...schedule({ x: 0.6, y: 0.2 }, 0)
}

describe('Task coordinates', () => {
  it('maps increasing priority upwards and earlier starts to the right', () => {
    expect(quadrantOf({ x: 0.5, y: 0.5 })).toBe(1)
    expect(quadrantOf({ x: 0.1, y: 0.99 })).toBe(2)
    expect(quadrantOf({ x: 0.5, y: 0 })).toBe(3)
    expect(quadrantOf({ x: 0.1, y: 0.1 })).toBe(4)
  })
  it('keeps pointer offsets relative to the plot and clamps both edges', () => {
    const start = { x: 0.25, y: 0.25 }
    expect(moveBy(start, 500, -250, 1000, 500)).toEqual({ x: 0.75, y: 0.75 })
    expect(moveBy(start, -900, -900, 1000, 500)).toEqual({ x: 0, y: 1 })
    expect(moveBy(start, 900, 900, 1000, 500)).toEqual({ x: 1, y: 0 })
  })
  it('reschedules from the drop time and rolls ETA through queue, run and due', () => {
    expect(estimate(quick, 0, false).label).toBe('~34m')
    const moved = { ...quick, ...schedule({ x: 0.9, y: 0.8 }, 5 * minute) }
    expect(moved).toMatchObject({ priority: 80, quadrant: 1, scheduledAt: 11 * minute })
    expect(estimate(moved, 5 * minute, false)).toEqual({
      label: '~16m',
      wait: 6,
      run: 10,
      minutes: 16
    })
    expect(estimate(moved, 17 * minute, false)).toMatchObject({ label: '~4m', wait: 0, run: 4 })
    expect(estimate(moved, 25 * minute, false).label).toBe('Due')
    expect(estimate({ ...quick, ...schedule({ x: 0, y: 1 }, 0) }, 0, false).label).toBe('Needs you')
    expect(estimate({ ...quick, ...schedule({ x: 0, y: 0 }, 0) }, 0, false).label).toBe('Off-peak')
  })
  it('draws visible prerequisites and one conflict per overlapping pair', () => {
    const conflict = {
      ...quick,
      writes: [...critical.writes, ...critical.writes],
      after: ['build', 'hidden']
    }
    const unrelated = { ...critical, key: 'relay', writes: ['relay/src/build.ts'] }
    expect(taskEdges([critical, conflict, unrelated])).toEqual([
      { from: 'build', to: 'docs' },
      { from: 'build', to: 'docs', conflict: 'desktop/src/build.ts' }
    ])
  })
})

describe('Resource recovery', () => {
  it('halves background threads, cleans, yields only concurrent work and resumes incrementally', () => {
    const tasks = [critical, quick]
    const step = (state: typeof initialRecovery) =>
      advanceRecovery(state, state.events.length + 1, tasks)
    const protect = step(initialRecovery)
    expect(protect).toMatchObject({ phase: 'protect', threads: 4 })
    const clean = step(protect)
    expect(clean.phase).toBe('clean')
    const checkpoint = step(clean)
    expect(checkpoint).toMatchObject({ phase: 'yield', yielded: ['docs'] })
    expect(estimate(quick, 0, true).label).toBe('Yielded')
    const sample = samplePool(checkpoint, 0, tasks)
    expect(sample.disk).toBeLessThan(samplePool(protect, 0, tasks).disk)
    expect(sample.providers).toEqual([{ name: 'github', active: 1 }])
    let state = checkpoint
    for (const threads of [5, 6, 7, 8]) {
      state = step(state)
      expect(state.yielded).toEqual([])
      expect(state.threads).toBe(threads)
      expect(isRecovering(state)).toBe(threads < 8)
    }
    expect(state.phase).toBe('recovered')
    expect(state.events).toHaveLength(7)
    expect(samplePool(state, 0, tasks).providers[0].active).toBe(2)
    expect(step(state).phase).toBe('protect')
  })
  it('completes an empty queue and bounds the event history', () => {
    let state = initialRecovery
    for (let i = 0; i < 35; i++) {
      state = advanceRecovery(state, i, [])
      expect(state.threads).toBeGreaterThan(0)
    }
    expect(state.phase).toBe('recovered')
    expect(state.events).toHaveLength(20)
    expect(state.events[0].time).toBe(34)
  })
})

it('reads long estimates in hours and short ones in minutes', () => {
  expect(remainingTime(translate, 0)).toBe('Due')
  expect(remainingTime(translate, 89)).toBe('~89m')
  expect(remainingTime(translate, 90)).toBe('~2h')
  expect(remainingTime(translate, 1740)).toBe('~29h')
})
