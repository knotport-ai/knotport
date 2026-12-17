import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import { workerAgentPool } from './worker-agent-slots-runtime'
import type { WorkerAgentConcurrencySettings } from '../../../../../shared/orchestration/workers/worker-agent-concurrency'
import type { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'
import type { RuntimeStore } from '../../../construction/runtime-store-contract'

const stream = vi.hoisted(() => ({ observe: vi.fn(), stop: vi.fn() }))
vi.mock('../../../../native-backend/resource-telemetry', () => ({
  ResourceTelemetryClient: class {
    subscribe(listener: (sample: ResourceTelemetrySnapshot) => void) {
      stream.observe.mockImplementation(listener)
      return stream.stop
    }
  }
}))
vi.mock('../../../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => ':memory:'
}))

afterEach(() => {
  vi.useRealTimers()
})

it('shares a host budget between accounts, wakes waiters on a rise and restores fixed admission immediately', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  const settings: WorkerAgentConcurrencySettings = {
    maxConcurrentWorkers: 4,
    adaptiveWorkerConcurrency: true
  }
  let change!: (
    updates: WorkerAgentConcurrencySettings,
    settings: WorkerAgentConcurrencySettings
  ) => void
  const store = {
    getSettings: () => settings,
    onSettingsChanged: (fn: typeof change) => {
      change = fn
      return () => {}
    }
  } as unknown as RuntimeStore
  const runtime = { getOrchestrationDb: () => db, requireStore: () => store }
  try {
    const pool = workerAgentPool(runtime)
    const { slots } = pool
    expect(workerAgentPool(runtime)).toBe(pool)
    const run = db.createRun({
      objective: 'Test slots',
      coordinatorHandle: 'term_owner',
      coordinatorPaneKey: null
    })
    function place(agent: string) {
      const task = db.createTask({ runId: run.id, spec: `Run ${agent}` })
      const { id } = db.createDispatchContext({
        taskId: task.id,
        assigneeHandle: `term_${task.id}`,
        creator: { kind: 'system' },
        maxDepth: 5
      })
      db.db
        .prepare(
          "INSERT INTO worker_dispatches (dispatch_id,state,start_options) VALUES (?, 'starting', ?)"
        )
        .run(id, JSON.stringify({ agent }))
      return id
    }
    for (const agent of ['a', 'b', 'c']) {
      await slots.wait(agent, place(agent), new AbortController().signal)
    }
    const fourth = place('b')

    const signal = new AbortController().signal
    const waiting = slots.wait('b', fourth, signal)
    for (let i = 0; i < 13; i++) {
      stream.observe({
        sampledAtMs: Date.now(),
        host: { cpuBusyPct: 30, memoryPressure: 'normal', ramUsedMiB: 500, ramTotalMiB: 8000 },
        power: { thermal: 'nominal', lowPowerMode: false, source: 'ac' }
      })
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(pool.governor.effectiveLimit).toBe(4)
    expect(slots.queueDepth).toBe(0)
    await waiting
    for (let i = 0; i < 11; i++) {
      stream.observe({ sampledAtMs: Date.now(), host: {}, power: { thermal: 'critical' } })
      vi.advanceTimersByTime(1000)
    }
    expect(pool.governor.effectiveLimit).toBe(3)
    db.db.prepare('DELETE FROM worker_dispatches WHERE dispatch_id=?').run(fourth)
    const fifth = place('c')
    const held = slots.wait('c', fifth, signal)
    expect(slots.queueDepth).toBe(1)
    settings.adaptiveWorkerConcurrency = false
    change({ adaptiveWorkerConcurrency: false }, settings)
    expect(pool.governor.effectiveLimit).toBe(4)
    await vi.advanceTimersByTimeAsync(0)
    expect(pool.governor).toMatchObject({ policyMode: 'static', effectiveLimit: 4, queueDepth: 0 })
    expect(stream.stop).toHaveBeenCalledOnce()
    await held
  } finally {
    db.close()
  }
})
