import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource } from '../../db/schedule-source'
import { readScanBatch } from '../../db/schedule-scans'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import { ScheduleScanner } from './scanner'

// File-backed SQLite in the disposable test profile. Execute the reader's query in process.
vi.mock('../../db/reader-worker/orchestration-reader-client', () => ({
  orchestrationReader: () => ({
    read: async (db: OrchestrationDb, _verb: string, cursor: number) => readScanBatch(db, cursor)
  })
}))

const placement = {
  quadrant: 2,
  x: 0.21,
  y: 0.85,
  minutes: 32,
  tier: 'L2',
  after: [],
  modules: ['src/plan'],
  rationale: 'Requires review.'
}
const placed = (prompt: string): unknown[] => JSON.parse(prompt.split('\n').at(-1)!)
const reply = (prompt: string) => ({
  model: 'codex/test',
  raw: JSON.stringify(placed(prompt).map((_, index) => ({ ...placement, index })))
})

function fixture() {
  vi.useFakeTimers()
  const directory = mkdtempSync(join(tmpdir(), 'schedule-cache-test-'))
  const db = new OrchestrationDb(join(directory, 'schedule.db'))
  const run = db.createRun({
    objective: 'Ship reports',
    coordinatorHandle: 'owner',
    coordinatorPaneKey: null
  })
  return {
    db,
    add: (spec: string) => db.createTask({ runId: run.id, spec }),
    // Fires the objective trigger for every task in the run without changing any scan input.
    touchRun: () => {
      const objective = db.db.prepare('UPDATE runs SET objective=? WHERE id=?')
      objective.run('Interim objective', run.id)
      objective.run('Ship reports', run.id)
    },
    close: () => {
      db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

/** A scan model that answers only when released, so tests can change tasks mid-flight. */
function gatedModel() {
  let gate = Promise.withResolvers<void>()
  const generate = vi.fn(async (prompt: string) => {
    await gate.promise
    return reply(prompt)
  })
  return {
    generate,
    release: () => {
      gate.resolve()
      gate = Promise.withResolvers<void>()
    }
  }
}

afterEach(() => vi.useRealTimers())

it('caches the first scan and answers an identical task set again without a scan session', async () => {
  const f = fixture()
  try {
    const tasks = [f.add('Draft report'), f.add('Review report')]
    const model = gatedModel()
    new ScheduleScanner(f.db, model.generate, 10)
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(1)
    expect(placed(model.generate.mock.calls[0][0])).toHaveLength(2)
    // A change that reverts mid-flight discards the answer, then the same task set is walked again.
    f.touchRun()
    model.release()
    await vi.advanceTimersByTimeAsync(100)
    expect(model.generate).toHaveBeenCalledTimes(1)
    const scans = readScheduleSource(f.db).scans
    expect([...scans.keys()].sort()).toEqual(tasks.map((task) => `task:${task.id}`).sort())
    for (const task of tasks) {
      expect(scans.get(`task:${task.id}`)?.placement).toMatchObject({
        rationale: placement.rationale,
        minutes: placement.minutes
      })
    }
    // The reused answer keeps the model that produced it.
    expect(f.db.db.prepare('SELECT DISTINCT model FROM schedule_scans').all()).toEqual([
      { model: 'codex/test' }
    ])
  } finally {
    f.close()
  }
})

it('scans again once a task status changes, a task is added or a rescan is forced', async () => {
  const f = fixture()
  try {
    const first = f.add('Draft report')
    f.add('Review report')
    const model = gatedModel()
    const scanner = new ScheduleScanner(f.db, model.generate, 10)
    await vi.advanceTimersByTimeAsync(30)
    model.release()
    await vi.advanceTimersByTimeAsync(100)
    expect(model.generate).toHaveBeenCalledTimes(1)

    f.db.db.prepare('UPDATE tasks SET status=? WHERE id=?').run('blocked', first.id)
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(2)
    expect(placed(model.generate.mock.calls[1][0])).toEqual([
      expect.objectContaining({ description: 'Draft report', status: 'blocked' })
    ])
    model.release()
    await vi.advanceTimersByTimeAsync(100)

    const added = f.add('Publish report')
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(3)
    expect(placed(model.generate.mock.calls[2][0])).toEqual([
      expect.objectContaining({ ref: `task:${added.id}` })
    ])
    model.release()
    await vi.advanceTimersByTimeAsync(100)
    expect(readScheduleSource(f.db).scans.size).toBe(3)

    // The same discarded-then-identical walk as above, but a forced rescan bypasses the cache.
    f.touchRun()
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(3)
    f.db.db.exec('DELETE FROM schedule_scans')
    f.touchRun()
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(4)
    f.touchRun()
    model.release()
    await vi.advanceTimersByTimeAsync(1)
    scanner.forceRescan()
    await vi.advanceTimersByTimeAsync(30)
    expect(model.generate).toHaveBeenCalledTimes(5)
    expect(placed(model.generate.mock.calls[4][0])).toHaveLength(3)
    model.release()
    await vi.advanceTimersByTimeAsync(100)
    expect(model.generate).toHaveBeenCalledTimes(5)
    expect(readScheduleSource(f.db).scans.size).toBe(3)
  } finally {
    f.close()
  }
})

it('hands the scan model a prompt builder for its own harness profile', async () => {
  const f = fixture()
  try {
    f.add('Draft report')
    const generate = vi.fn(
      async (
        prompt: string,
        _signal: AbortSignal,
        promptFor?: (profile: HarnessProfile) => string
      ) => {
        expect(promptFor?.('guided')).toBe(prompt)
        expect(promptFor?.('frontier-native')).not.toContain('Reason about objectives')
        return reply(prompt)
      }
    )
    new ScheduleScanner(f.db, generate, 10)
    await vi.advanceTimersByTimeAsync(30)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate.mock.calls[0][0]).toContain('Reason about objectives')
  } finally {
    f.close()
  }
})
