import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'

type PoolRuntime = Pick<KnotportRuntimeService, 'getOrchestrationDb'>

const stopped = new WeakSet<PoolRuntime>()
const generations = new WeakMap<PoolRuntime, { db: OrchestrationDb; controller: AbortController }>()

export class PoolClosed extends Error {
  constructor() {
    super('Worker admission closed')
  }
}

/** Runtime shutdown is permanent. A database close retires only its own generation. */
export function shutdownWorkerPool(runtime: PoolRuntime) {
  stopped.add(runtime)
  generations.get(runtime)?.controller.abort(new PoolClosed())
}

export function workerPoolStopped(runtime: PoolRuntime) {
  return stopped.has(runtime)
}

export function workerPoolLifetime(runtime: PoolRuntime, db: OrchestrationDb) {
  if (stopped.has(runtime)) {
    throw new PoolClosed()
  }
  const previous = generations.get(runtime)
  if (previous?.db === db) {
    previous.controller.signal.throwIfAborted()
    return previous.controller.signal
  }
  previous?.controller.abort(new PoolClosed())
  const controller = new AbortController()
  generations.set(runtime, { db, controller })
  db.onClose(() => controller.abort(new PoolClosed()))
  return controller.signal
}
