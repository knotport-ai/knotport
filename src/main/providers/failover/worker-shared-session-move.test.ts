import { expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { readWorkerOccupancy } from '../../runtime/orchestration/db/worker-occupancy'
import { workerAgentPool } from '../../runtime/orchestration/workers/agent-slots/worker-agent-slots-runtime'
import { shutdownWorkerPool } from '../../runtime/orchestration/workers/agent-slots/worker-pool-lifetime'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { FailoverHost } from './session-failover-actions'
import { moveWithWorkerCapacity } from './worker-provider-move'

const switchProvider = vi.hoisted(() => vi.fn<() => Promise<boolean>>())
vi.mock('../../bots/bot-provider-failover', () => ({
  switchBotSessionProviderInPlace: switchProvider
}))

function fixture() {
  const db = new OrchestrationDb(':memory:')
  const settings = { maxConcurrentWorkers: 4, maxConcurrentWorkersPerAgent: 2 }
  const runtime = {
    getOrchestrationDb: () => db,
    requireStore: () => ({ getSettings: () => settings })
  } as unknown as KnotportRuntimeService
  const run = db.createRun({
    objective: 'Shared session',
    coordinatorHandle: 'term_coord',
    coordinatorPaneKey: null
  })
  function place(agent: string) {
    return db.createStartingWorkerDispatch({
      taskRunId: run.id,
      taskSpec: 'Check',
      creator: { kind: 'system' },
      maxDepth: 4,
      startOptions: { agent }
    }).dispatch.id
  }
  const ids = [place('claude'), place('claude')]
  db.db.prepare("UPDATE worker_dispatches SET state='ready'").run()
  const record = { provider: 'claude' }
  const host = { deps: { store: { getRecord: () => record } } } as unknown as FailoverHost
  const entered = Promise.withResolvers<void>()
  const journal = Promise.withResolvers<boolean>()
  switchProvider.mockImplementationOnce(() => {
    entered.resolve()
    return journal.promise
  })
  const move = moveWithWorkerCapacity(
    runtime,
    host,
    { role: { kind: 'worker', dispatchIds: ids }, sessionId: 'shared' },
    'claude',
    'codex',
    'Move'
  )
  return { db, runtime, record, place, ids, entered: entered.promise, journal, move }
}

it('keeps the committed destination charged when one of two dispatches stops during journal work', async () => {
  const { db, runtime, record, place, ids, entered, journal, move } = fixture()
  try {
    await entered
    record.provider = 'codex'
    db.beginWorkerStop(ids[0], 'epoch')
    journal.resolve(true)
    await expect(move).resolves.toEqual({ moved: true, retired: true })
    const { slots } = workerAgentPool(runtime)
    await slots.refresh()
    expect(slots.running('codex')).toBe(2)
    db.settleWorkerStop(ids[0])
    await slots.refresh()
    expect(readWorkerOccupancy(db, [])).toMatchObject([{ id: ids[1], agent: 'codex' }])
    expect(slots.running('codex')).toBe(1)
    await slots.wait('codex', place('codex'), new AbortController().signal)
    const controller = new AbortController()
    const queued = vi.fn()
    const waiting = slots.wait('codex', place('codex'), controller.signal, queued)
    await vi.waitFor(() => expect(queued).toHaveBeenCalledOnce())
    expect(slots.running('codex')).toBe(2)
    expect(slots.queueDepth).toBe(1)
    controller.abort()
    await expect(waiting).rejects.toThrow()
  } finally {
    db.close()
  }
})

it.each(['before', 'after', 'uncommitted'])(
  'reconciles on lifetime retirement %s provider commit',
  async (mode) => {
    const { db, runtime, record, entered, journal, move } = fixture()
    try {
      await entered
      if (mode === 'after') {
        record.provider = 'codex'
      }
      shutdownWorkerPool(runtime)
      if (mode === 'before') {
        record.provider = 'codex'
      }
      journal.resolve(mode !== 'uncommitted')
      await expect(move).resolves.toEqual({ moved: mode !== 'uncommitted', retired: true })
      expect(readWorkerOccupancy(db, []).map((row) => row.agent)).toEqual([
        record.provider,
        record.provider
      ])
    } finally {
      db.close()
    }
  }
)
