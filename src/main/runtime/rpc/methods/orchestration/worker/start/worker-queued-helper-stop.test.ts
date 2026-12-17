import { it, expect, vi } from 'vitest'
import { createWorkerReleaseFixture } from '../release/worker-release.test-fixture'
import { workerAgentPool } from '../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import { queueBehindAgentSlot } from './readiness/worker-agent-slot-gate'
import { stopHelperAfterStart, withStoppedHelpers } from '../worker-stop'
import type { RuntimeStore } from '../../../../../construction/runtime-store-contract'

it.each([true, false])(
  'a stopped parent fences a queued child before launch, immediate traversal=%s',
  async (traverse) => {
    const { runtime, db, activeRunId } = createWorkerReleaseFixture()
    vi.spyOn(runtime, 'peekStore').mockReturnValue({
      getSettings: () => ({ maxConcurrentWorkers: 4, maxConcurrentWorkersPerAgent: 1 })
    } as unknown as RuntimeStore)
    try {
      const create = (agent: string) =>
        db.createStartingWorkerDispatch({
          runtimeEpoch: runtime.getRuntimeId(),
          taskSpec: 'Check',
          taskRunId: activeRunId,
          creator: { kind: 'system' },
          maxDepth: 5,
          startOptions: { agent }
        })
      const parent = create('a').dispatch.id
      const busy = create('b').dispatch.id
      db.db.prepare("UPDATE worker_dispatches SET state='ready'").run()
      const { dispatch, task } = create('b')
      db.db
        .prepare('UPDATE dispatch_contexts SET creator_dispatch_id=? WHERE id=?')
        .run(parent, dispatch.id)
      const deliverBrief = vi.fn()
      const launch = vi.fn(async () => {
        deliverBrief()
        return true
      })
      const receipt = await queueBehindAgentSlot(
        {
          runtime,
          agent: 'b',
          setupStage: { db, dispatchId: dispatch.id },
          receipt: { runId: activeRunId, taskId: task.id, launch: {}, mode: {} },
          timeoutMs: 1000,
          onHandedOver: vi.fn(),
          fail: async (error) => db.failWorkerStart(dispatch.id, 'start', String(error))
        },
        launch
      )
      expect(receipt).toMatchObject({ stage: 'queued_for_agent' })
      await stopHelperAfterStart(runtime, receipt, undefined)
      db.beginWorkerStop(parent, runtime.getRuntimeId())
      db.settleWorkerStop(parent)
      if (traverse) {
        const stopped = await withStoppedHelpers(runtime, parent, undefined, {
          dispatchId: parent,
          state: 'stopped',
          alreadySettled: false,
          processAction: 'none'
        })
        expect(stopped.helpers?.[0].outcome).toBe('stopped')
        expect(workerAgentPool(runtime).slots.queueDepth).toBe(0)
      }
      db.beginWorkerStop(busy, runtime.getRuntimeId())
      db.settleWorkerStop(busy)
      await vi.waitFor(() => expect(workerAgentPool(runtime).slots.queueDepth).toBe(0))
      await new Promise((resolve) => setImmediate(resolve))
      expect(launch).not.toHaveBeenCalled()
      expect(deliverBrief).not.toHaveBeenCalled()
      expect(['stopped', 'failed']).toContain(db.getWorkerDispatch(dispatch.id)?.state)
    } finally {
      db.close()
    }
  }
)
