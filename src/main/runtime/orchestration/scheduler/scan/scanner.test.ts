import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource, saveProposal } from '../../db/schedule-source'
import { readScanBatch } from '../../db/schedule-scans'
import { projectTasks } from '../projection'
import { ScheduleScanner } from './scanner'
import { batchSize, boardInput, parseScans, scanInput, scanVersion } from './contract'

// File-backed SQLite in the disposable test profile. Execute the reader's query in process.
vi.mock('../../db/reader-worker/orchestration-reader-client', () => ({
  orchestrationReader: () => ({
    read: async (db: OrchestrationDb, verb: string, cursor: number) => {
      expect(verb).toBe('scanBatch')
      return readScanBatch(db, cursor)
    }
  })
}))

const placement = {
  index: 0,
  quadrant: 2,
  x: 0.21,
  y: 0.85,
  minutes: 32,
  tier: 'L2',
  after: [],
  modules: ['src/plan'],
  rationale: 'Requires review.'
}
const reply = (prompt: string) => {
  const tasks: unknown[] = JSON.parse(prompt.split('\n').at(-1)!)
  return {
    model: 'codex/test',
    raw: JSON.stringify(tasks.map((_, index) => ({ ...placement, index })))
  }
}
const manual = { pin: { x: 0.91, y: 0.15 }, priority: 15, preferredLane: 3 } as const
function fixture() {
  vi.useFakeTimers()
  const directory = mkdtempSync(join(tmpdir(), 'schedule-test-'))
  const path = join(directory, 'schedule.db')
  const original = new OrchestrationDb(path)
  const run = original.createRun({
    objective: 'Ship reports',
    coordinatorHandle: 'owner',
    coordinatorPaneKey: null
  })
  let db = original
  return {
    get db() {
      return db
    },
    add: (spec: string) => db.createTask({ runId: run.id, spec }),
    restart: () => {
      db.close()
      db = new OrchestrationDb(path)
    },
    close: () => {
      db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

afterEach(() => vi.useRealTimers())

it('upgrades a large backlog, persists fingerprints, then scans only changes across restarts', async () => {
  const f = fixture()
  try {
    const tasks = Array.from({ length: 103 }, (_, index) => f.add(`Work ${index}`))
    f.db.db.exec('DROP TABLE schedule_scans')
    f.restart()
    const generate = vi.fn(async (prompt: string) => reply(prompt))
    new ScheduleScanner(f.db, generate, 10)
    await vi.advanceTimersByTimeAsync(1000)
    expect(generate).toHaveBeenCalledTimes(Math.ceil(tasks.length / batchSize))
    expect(
      generate.mock.calls.every(
        ([prompt]) => JSON.parse(prompt.split('\n').at(-1)!).length <= batchSize
      )
    ).toBe(true)
    expect(readScheduleSource(f.db).scans.size).toBe(tasks.length)
    expect(
      f.db.db.prepare('SELECT version,model,scanned_at FROM schedule_scans LIMIT 1').get()
    ).toMatchObject({
      version: scanVersion,
      model: 'codex/test',
      scanned_at: expect.any(Number)
    })
    f.restart()
    generate.mockClear()
    new ScheduleScanner(f.db, generate, 10)
    await vi.advanceTimersByTimeAsync(50)
    f.db.db.prepare('UPDATE tasks SET spec=spec WHERE id=?').run(tasks[0].id)
    await vi.advanceTimersByTimeAsync(50)
    expect(generate).not.toHaveBeenCalled()
    f.db.db.prepare('UPDATE tasks SET spec=? WHERE id=?').run('Revised scope', tasks[1].id)
    await vi.advanceTimersByTimeAsync(50)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(JSON.parse(generate.mock.calls[0][0].split('\n').at(-1)!)).toEqual([
      expect.objectContaining({ description: 'Revised scope' })
    ])
    f.add('New item')
    await vi.advanceTimersByTimeAsync(50)
    expect(generate).toHaveBeenCalledTimes(2)
  } finally {
    f.close()
  }
})

it('preserves prior and mid-flight drags, fences stale resets, and exposes the latest placement on reset', async () => {
  const f = fixture()
  try {
    const key = `task:${f.add('One').id}`
    const other = `task:${f.add('Two').id}`
    const change = { verb: 'propose', key, preference: manual, revision: 0 } as const
    expect(saveProposal(f.db, change)).toEqual({ revision: 1 })
    const gate = Promise.withResolvers<void>()
    const generate = vi.fn(async (prompt: string) => {
      await gate.promise
      return reply(prompt)
    })
    new ScheduleScanner(f.db, generate, 10)
    await vi.advanceTimersByTimeAsync(30)
    expect(saveProposal(f.db, { ...change, key: other, revision: 1 })).toEqual({ revision: 2 })
    f.add('During flight')
    await vi.advanceTimersByTimeAsync(100)
    expect(generate).toHaveBeenCalledTimes(1)
    gate.resolve()
    await vi.advanceTimersByTimeAsync(40)
    expect(generate).toHaveBeenCalledTimes(2)
    const source = readScheduleSource(f.db)
    expect(source.revision).toBe(2)
    for (const task of projectTasks(source, []).filter((t) => [key, other].includes(t.key))) {
      expect(task.preference).toEqual(manual)
      expect(task.scan?.preference.pin).toEqual({ x: 0.21, y: 0.85 })
    }
    expect(saveProposal(f.db, { ...change, preference: null })).toEqual({
      revision: 2,
      rejected: 'stale'
    })
    expect(saveProposal(f.db, { ...change, preference: null, revision: 2 })).toEqual({
      revision: 3
    })
    const reset = readScheduleSource(f.db)
    expect(reset.preferences.has(key)).toBe(false)
    expect(reset.scans.get(key)?.placement.minutes).toBe(32)
    expect(reset.revision).toBe(3)
  } finally {
    f.close()
  }
})

it('waits for refreshed quota, ignores superseded content and cancels pending work on close', async () => {
  const f = fixture()
  try {
    const task = f.add('Old')
    const gate = Promise.withResolvers<void>()
    let aborted = false
    const generate = vi.fn(async (prompt: string, signal: AbortSignal) => {
      if (prompt.includes('Old') && !allowed) {
        return null
      }
      signal.addEventListener('abort', () => {
        aborted = true
      })
      await gate.promise
      return reply(prompt)
    })
    let allowed = false
    const scanner = new ScheduleScanner(f.db, generate, 10)
    await vi.advanceTimersByTimeAsync(100)
    expect(scanner.status).toBe('deferred')
    f.add('Added')
    await vi.advanceTimersByTimeAsync(1000)
    expect(generate).toHaveBeenCalledTimes(1)
    allowed = true
    scanner.quotaChanged()
    await vi.advanceTimersByTimeAsync(10)
    expect(generate).toHaveBeenCalledTimes(2)
    f.db.db.prepare('UPDATE tasks SET spec=? WHERE id=?').run('New', task.id)
    gate.resolve()
    await vi.advanceTimersByTimeAsync(1)
    expect(readScheduleSource(f.db).scans.has(`task:${task.id}`)).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    expect(generate.mock.calls[2][0]).toContain('New')
    const pending = Promise.withResolvers<void>()
    generate.mockImplementation(async (prompt, signal) => {
      signal.addEventListener('abort', () => {
        aborted = true
      })
      await pending.promise
      return reply(prompt)
    })
    const late = f.add('Canceled')
    await vi.advanceTimersByTimeAsync(10)
    expect(scanner.status).toBe('scanning')
    f.restart()
    expect(aborted).toBe(true)
    pending.resolve()
    await vi.advanceTimersByTimeAsync(100)
    expect(readScheduleSource(f.db).scans.has(`task:${late.id}`)).toBe(false)
  } finally {
    f.close()
  }
})

it('deduplicates board context across reordered labels and time-only updates', async () => {
  const f = fixture()
  try {
    const generate = vi.fn(async (prompt: string) => reply(prompt))
    const scanner = new ScheduleScanner(f.db, generate, 10)
    const card = {
      key: 'github:1',
      status: 'queued' as const,
      dispatchIds: [],
      updatedAt: 1,
      context: {
        title: 'Report',
        state: 'open',
        labels: ['a', 'b'],
        ref: '#1',
        url: 'https://example.org/item',
        links: ['#2']
      }
    }
    scanner.offer(boardInput(card)!)
    await vi.advanceTimersByTimeAsync(20)
    scanner.offer(
      boardInput({ ...card, updatedAt: 2, context: { ...card.context, labels: ['b', 'a'] } })!
    )
    await vi.advanceTimersByTimeAsync(20)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(readScheduleSource(f.db, [card.key]).scans.get(card.key)?.placement.rationale).toBe(
      placement.rationale
    )
  } finally {
    f.close()
  }
})

it('rejects duplicate, malformed and incomplete answers and bounds coordinates, durations and paths', () => {
  const input = scanInput('a', { title: 'a', status: 'ready', links: [] })
  expect(() => parseScans('[{}]', [input])).toThrow()
  expect(() => parseScans('[]', [input])).toThrow()
  expect(() =>
    parseScans(JSON.stringify([placement, placement]), [input, { ...input, key: 'b' }])
  ).toThrow()
  const raw = JSON.stringify([
    {
      ...placement,
      x: 5,
      y: -3,
      minutes: 9999,
      after: [0, 49],
      modules: ['../bad', '/root', 'src/a']
    }
  ])
  expect(parseScans(raw, [input]).get('a')).toMatchObject({
    preference: { pin: { x: 0.49, y: 0.5 } },
    minutes: 1440,
    after: [],
    modules: ['src/a']
  })
})
