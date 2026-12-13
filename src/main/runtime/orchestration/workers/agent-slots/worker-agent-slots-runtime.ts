import { resolveMaxConcurrentWorkersPerAgent } from '../../../../../shared/orchestration/workers/worker-agent-concurrency'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { WorkerAgentSlots, type OpenAgentWorker } from './worker-agent-slots'

type SlotRuntime = Pick<KnotportRuntimeService, 'getOrchestrationDb' | 'requireStore'>

const byRuntime = new WeakMap<SlotRuntime, WorkerAgentSlots>()

/** Open worker Dispatches this host runs on `agent`; a paired server's run on its own accounts. */
export function openLocalWorkersForAgent(db: OrchestrationDb, agent: string): OpenAgentWorker[] {
  const rows = db.db
    .prepare(
      `SELECT w.dispatch_id AS id, w.state AS state FROM worker_dispatches w
       JOIN dispatch_contexts d ON d.id = w.dispatch_id
       WHERE d.status IN ('pending', 'dispatched')
         AND w.state NOT IN ('succeeded', 'failed', 'stopped', 'abandoned')
         AND json_valid(w.start_options)
         AND json_extract(w.start_options, '$.agent') = ?
         AND NOT EXISTS (SELECT 1 FROM federated_dispatches f WHERE f.dispatch_id = w.dispatch_id)`
    )
    .all(agent) as { id: string; state: string }[]
  return rows.map((row) => ({ id: row.id, starting: row.state === 'starting' }))
}

export function workerAgentSlots(runtime: SlotRuntime): WorkerAgentSlots {
  let slots = byRuntime.get(runtime)
  if (!slots) {
    slots = new WorkerAgentSlots({
      openWorkers: (agent) => openLocalWorkersForAgent(runtime.getOrchestrationDb(), agent),
      cap: () => resolveMaxConcurrentWorkersPerAgent(runtime.requireStore().getSettings()),
      setTimer: (run, delayMs) => {
        const timer = setTimeout(run, delayMs)
        timer.unref?.()
        return { cancel: () => clearTimeout(timer) }
      }
    })
    byRuntime.set(runtime, slots)
  }
  return slots
}
