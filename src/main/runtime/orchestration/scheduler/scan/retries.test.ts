import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource } from '../../db/schedule-source'
import { batchSize, boardInput } from './contract'
import { ScheduleScanner } from './scanner'

const invalid = { model: 'codex/test', raw: 'invalid' }
function valid(titles: string[]) {
  return {
    model: 'codex/test',
    raw: JSON.stringify(
      titles.map((_, index) => ({
        index,
        quadrant: 1,
        x: 0.85,
        y: 0.95,
        after: [],
        modules: [],
        tier: 'L2',
        minutes: 30,
        rationale: 'Ready.'
      }))
    )
  }
}
afterEach(() => vi.useRealTimers())

it('advances past a malformed first batch, backs off twice, then retries only changed fingerprints', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  try {
    const run = db.createRun({
      objective: 'Ship',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    const tasks = Array.from({ length: batchSize + 3 }, (_, i) =>
      db.createTask({ runId: run.id, spec: `Work ${i + 1}` })
    )
    const attempts: string[][] = []
    const scanner = new ScheduleScanner(
      db,
      async (prompt) => {
        const inputs: { description: string }[] = JSON.parse(prompt.split('\n').at(-1)!)
        const titles = inputs.map((item) => item.description)
        attempts.push(titles)
        return titles.includes('Work 1') ? invalid : valid(titles)
      },
      10
    )
    await vi.advanceTimersByTimeAsync(100)
    const work = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => `Work ${from + i}`)
    expect(attempts).toEqual([work(1, batchSize), work(batchSize + 1, 3)])
    expect(readScheduleSource(db).scans.size).toBe(3)
    scanner.quotaChanged()
    await vi.advanceTimersByTimeAsync(29000)
    expect(attempts).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(attempts[2]).toEqual(attempts[0])
    await vi.advanceTimersByTimeAsync(119000)
    expect(attempts).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(600000)
    expect(attempts).toHaveLength(4)
    expect(attempts[3]).toEqual(attempts[0])
    db.db.prepare('UPDATE tasks SET spec=? WHERE id=?').run('Corrected', tasks[2].id)
    await vi.advanceTimersByTimeAsync(100)
    expect(attempts.slice(4)).toEqual([['Corrected']])
    expect(readScheduleSource(db).scans.size).toBe(4)
  } finally {
    db.close()
  }
})

it('invalidates a pending retry on an edited card without replaying the failed version', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  try {
    const generate = vi.fn(async (prompt: string) =>
      prompt.includes('Old') ? invalid : valid(['New'])
    )
    const scanner = new ScheduleScanner(db, generate, 10)
    const input = (title: string, updatedAt: number) =>
      boardInput({
        key: 'linear:1',
        status: 'queued',
        dispatchIds: [],
        updatedAt,
        context: { title, state: 'open', links: [], labels: [], ref: 'A', url: '' }
      })!
    scanner.offer(input('Old', 1))
    await vi.advanceTimersByTimeAsync(20)
    scanner.offer(input('Old', 2))
    await vi.advanceTimersByTimeAsync(5000)
    expect(generate).toHaveBeenCalledTimes(1)
    scanner.offer(input('New', 3))
    await vi.advanceTimersByTimeAsync(20)
    expect(generate).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(600000)
    expect(generate).toHaveBeenCalledTimes(2)
    expect(readScheduleSource(db, ['linear:1']).scans.get('linear:1')?.fingerprint).toBe(
      input('New', 3).fingerprint
    )
  } finally {
    db.close()
  }
})
