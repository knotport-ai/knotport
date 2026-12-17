import { expect, it } from 'vitest'
import { Guard } from '../../../../shared/orchestration/scheduler'
import { pool, task } from './scheduler-test-fixture'
import { Cycle, overlaps } from './graph'
import { agedPriority, ewma, Kernel } from './kernel'

it('returns the closed cycle without the path leading to it', () => {
  expect(
    () =>
      new Kernel([task('start', ['b']), task('b', ['c']), task('c', ['d']), task('d', ['b'])], pool)
  ).toThrow(new Cycle(['b', 'c', 'd', 'b']))
  expect(() => new Kernel([task('x', ['x'])], pool)).toThrow('x → x')
  expect(() => new Kernel([task('x', ['missing'])], pool)).toThrow('Missing dependency')
})
it('normalizes relative components, isolates distinct worktrees and locks shared Git roots', () => {
  const dir = { root: 'host:git', kind: 'dir' as const, path: 'a/b' }
  const file = { root: 'host:git', kind: 'file' as const, path: 'a/b/c' }
  expect(overlaps(dir, file)).toBe(true)
  expect(overlaps(dir, { ...file, path: 'a/bc' })).toBe(false)
  expect(overlaps(dir, { ...file, root: 'host:other' })).toBe(false)
  expect(overlaps({ ...dir, path: '.' }, file)).toBe(true)
  expect(overlaps(file, { ...file, path: 'a/b/c/d' })).toBe(false)
  const parse = (path: string) =>
    Guard.parse({ after: [], touches: [{ ...file, path }] }).touches[0].path
  expect(parse('a/./tmp/../b\\c')).toBe('a/b/c')
  for (const bad of ['/abs', '../outside', 'a/../../escape', 'C:/abs']) {
    expect(() => parse(bad)).toThrow()
  }
})
it('ages on minute boundaries and rolls remaining time through heartbeat, yield and settlement', () => {
  expect([59999, 60000, 9999999].map((t) => agedPriority(98, t))).toEqual([98, 99, 100])
  expect(ewma(1000, 3000)).toBe(1500)
  const lock = { root: 'worktree', kind: 'dir' as const, path: '.' }
  const k = new Kernel(
    [{ ...task('a'), touches: [lock] }, { ...task('b'), touches: [lock] }, task('c', ['a'])],
    pool
  )
  k.apply({ verb: 'heartbeat', key: 'b', remainingMs: 3000 }, 0)
  expect(k.plan(0).rows.map((r) => [r.ready, r.finishMs])).toEqual([
    [false, 2500],
    [false, 1500],
    [false, 3500]
  ])
  k.apply({ verb: 'settle', key: 'b', outcome: 'yield' }, 0)
  expect(k.plan(0).rows[0].ready).toBe(true)
  k.apply({ verb: 'settle', key: 'a', outcome: 'failed' }, 0)
  expect(k.plan(0).rows[2].finishMs).toBeNull()
  k.apply({ verb: 'settle', key: 'a', outcome: 'succeeded' }, 0)
  expect(k.plan(0).rows[2].ready).toBe(true)
})

it('reserves running slots by account and applies priority to the next available slot', () => {
  const k = new Kernel(
    [
      { ...task('busy'), account: 'first', status: 'running', startedAt: 0 },
      { ...task('queued'), account: 'first' },
      { ...task('other'), account: 'second' },
      { ...task('urgent'), account: 'first' }
    ],
    { ...pool, accountCap: 1, capacity: 3 }
  )
  expect(k.plan(0).rows.map((row) => row.startMs)).toEqual([0, 1000, 0, 2000])
  k.apply(
    {
      verb: 'propose',
      key: 'urgent',
      revision: 0,
      preference: { priority: 85, preferredLane: 1, pin: null }
    },
    0
  )
  expect(k.plan(0).rows.map((row) => row.startMs)).toEqual([0, 2000, 0, 1000])
  expect(k.plan(0).rows.map((row) => row.ready)).toEqual([false, false, true, false])
})

it('normalizes worker input and serializes only writers sharing the same directory', () => {
  const scope = { root: 'repo:shared-git', path: 'refs/heads', kind: 'dir' as const }
  const k = new Kernel(
    [
      { ...task('owner'), touches: [scope] },
      { ...task('writer'), touches: [{ ...scope, kind: 'file', path: 'refs/tmp/../heads/topic' }] },
      { ...task('reader'), touches: [{ ...scope, path: 'refs/heads-backup' }] }
    ],
    pool
  )
  expect(k.plan(0).rows.map((row) => row.startMs)).toEqual([0, 1000, 0])
  expect(k.plan(0).rows[0].conflicts).toEqual(['writer'])
})

it('serializes heavy work across accounts while keeping light slots available', () => {
  const scan = {
    tier: 'L3' as const,
    minutes: 10,
    modules: [],
    after: [],
    rationale: 'Build',
    preference: { priority: 80, preferredLane: 1 as const, pin: null }
  }
  const k = new Kernel(
    [
      { ...task('first'), account: 'a', scan },
      { ...task('second'), account: 'b', scan },
      task('light')
    ],
    pool
  )
  expect(k.plan(0).rows.map((row) => row.startMs)).toEqual([0, 1000, 0])
})
