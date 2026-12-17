import { afterEach, expect, it, vi } from 'vitest'
import type { BoardSeed, Frame, Preference } from '../../../../../shared/orchestration/scheduler'
import { replay } from '../../../../../shared/orchestration/scheduler'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource, saveProposal } from '../../db/schedule-source'
import { SchedulerClient } from '../client'
import { Kernel } from '../kernel'
import { projectTasks } from '../projection'
import { pool } from '../scheduler-test-fixture'
import { ScheduleSession } from '../session'
import { boardInput, scanInput } from './contract'
import { ScheduleScanner } from './scanner'

const answer = {
  model: 'codex/test',
  raw: JSON.stringify([
    {
      index: 0,
      quadrant: 2,
      x: 0.25,
      y: 0.85,
      minutes: 12,
      tier: 'L2',
      modules: [],
      after: [],
      rationale: 'Needs review.'
    }
  ])
}
function card(title: string, updatedAt: number): BoardSeed {
  return {
    key: 'github:1',
    dispatchIds: [],
    updatedAt,
    status: 'queued',
    context: { title, labels: [], links: [], ref: '#1', url: '', state: 'open' }
  }
}

function subscribe(db: OrchestrationDb, seed: BoardSeed) {
  const worker = new SchedulerClient()
  vi.spyOn(worker, 'send').mockImplementation(async (action, now = 0) => {
    if (action.verb !== 'load') {
      throw new Error('Expected a schedule refresh')
    }
    return { id: 1, ok: true, ...new Kernel(action.tasks, action.pool).plan(now) }
  })
  let frame: Frame | undefined
  const session = new ScheduleSession(
    db,
    [seed],
    0,
    async () => ({ ...pool, slots: [], quotas: [] }),
    (event) => {
      frame = replay(frame, event)
    },
    worker
  )
  return { session, row: () => frame?.rows[0] }
}
afterEach(() => vi.useRealTimers())

it.each([false, true])(
  'converges conflicting subscriptions over repeated refreshes (equal revisions %s)',
  async (equal) => {
    vi.useFakeTimers()
    const db = new OrchestrationDb(':memory:')
    const generate = vi.fn(async (_prompt: string) => answer)
    new ScheduleScanner(db, generate, 10)
    const earlier = card('Earlier', 1)
    const later = card('Later', equal ? 1 : 2)
    const winner =
      equal && boardInput(earlier)!.fingerprint > boardInput(later)!.fingerprint ? earlier : later
    const left = subscribe(db, earlier)
    const right = subscribe(db, later)
    try {
      for (let i = 0; i < 6; i++) {
        const views = i % 2 ? [left, right] : [right, left]
        for (const view of views) {
          await view.session.refresh()
          await vi.advanceTimersByTimeAsync(20)
        }
      }
      expect(generate.mock.calls.length).toBeLessThanOrEqual(equal ? 2 : 1)
      expect(generate.mock.calls.at(-1)![0]).toContain(winner.context!.title)
      expect(left.row()?.scan?.rationale).toBe('Needs review.')
      expect(right.row()?.scan).toEqual(left.row()?.scan)
      expect(readScheduleSource(db, [winner.key]).scans.get(winner.key)?.fingerprint).toBe(
        boardInput(winner)!.fingerprint
      )
    } finally {
      left.session.close()
      right.session.close()
      db.close()
    }
  }
)

it('records a newer timestamp even on a cache hit and supersedes queued older content', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  const generate = vi.fn(async () => answer)
  new ScheduleScanner(db, generate, 10)
  const first = subscribe(db, card('Original', 1))
  const stale = subscribe(db, card('Temporary', 2))
  const newest = subscribe(db, card('Original', 3))
  try {
    await first.session.refresh()
    await vi.advanceTimersByTimeAsync(20)
    await stale.session.refresh()
    await newest.session.refresh()
    await vi.advanceTimersByTimeAsync(20)
    await stale.session.refresh()
    await vi.advanceTimersByTimeAsync(20)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(stale.row()?.scan).toEqual(newest.row()?.scan)
  } finally {
    for (const view of [first, stale, newest]) {
      view.session.close()
    }
    db.close()
  }
})

it('withholds an edited bot item placement and rationale throughout quota deferral', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  let available = true
  const scanner = new ScheduleScanner(db, async () => (available ? answer : null), 10)
  const key = 'knotport:item:local:chief:one'
  const view = subscribe(db, {
    key,
    botUid: 'one',
    updatedAt: 1,
    status: 'queued',
    dispatchIds: []
  })
  const item = (description: string) =>
    scanInput(key, { title: 'Review', description, status: 'planned', links: [] })
  try {
    scanner.replaceItems([item('Old')])
    await vi.advanceTimersByTimeAsync(20)
    await view.session.refresh()
    expect(view.row()?.scan?.rationale).toBe('Needs review.')
    available = false
    scanner.replaceItems([item('Edited')])
    await vi.advanceTimersByTimeAsync(20)
    expect(scanner.status).toBe('deferred')
    await view.session.refresh()
    expect(view.row()?.scan).toBeUndefined()
    expect(readScheduleSource(db, [key]).scans.get(key)?.fingerprint).toBe(item('Old').fingerprint)
    available = true
    scanner.quotaChanged()
    await vi.advanceTimersByTimeAsync(20)
    await view.session.refresh()
    expect(view.row()?.scan?.preference.preferredLane).toBe(2)
    expect(readScheduleSource(db, [key]).scans.get(key)?.fingerprint).toBe(
      item('Edited').fingerprint
    )
  } finally {
    view.session.close()
    db.close()
  }
})

it('resolves collapsed task pins by revision in both orders and honors a card override or reset', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const run = db.createRun({
      objective: 'Delivery',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    const tasks = ['One', 'Two'].map((spec) => db.createTask({ runId: run.id, spec }))
    const dispatchIds = tasks.map(
      (task) =>
        db.createDispatchContext({
          taskId: task.id,
          creator: { kind: 'system' },
          assigneeHandle: `worker-${task.id}`,
          maxDepth: 5
        }).id
    )
    const seed: BoardSeed = {
      key: 'bot',
      botUid: 'one',
      updatedAt: 1,
      status: 'queued',
      dispatchIds
    }
    const initial = { priority: 20, preferredLane: 3, pin: { x: 0.8, y: 0.2 } } as const
    const recent = { priority: 80, preferredLane: 1, pin: { x: 0.7, y: 0.8 } } as const
    let revision = 0
    const save = (key: string, preference: Preference | null) => {
      expect(saveProposal(db, { verb: 'propose', key, preference, revision })).toEqual({
        revision: ++revision
      })
    }
    const check = (expected?: Preference) => {
      const source = readScheduleSource(db)
      for (const rows of [source.rows, source.rows.toReversed()]) {
        const projected = projectTasks({ ...source, rows }, [seed])
        expect(projected).toHaveLength(1)
        expect(projected[0].preference).toEqual(expected)
      }
    }
    save(`task:${tasks[0].id}`, initial)
    check(initial)
    save(`task:${tasks[1].id}`, recent)
    check(recent)
    save(seed.key, initial)
    save(`task:${tasks[0].id}`, recent)
    check(initial)
    save(seed.key, null)
    check()
  } finally {
    db.close()
  }
})
