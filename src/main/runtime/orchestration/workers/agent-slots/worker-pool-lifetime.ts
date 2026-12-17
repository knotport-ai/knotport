import type { OrchestrationDb } from '../../db/orchestration-db'

const stopped = new WeakSet<object>()
const generations = new WeakMap<object, { db: OrchestrationDb; controller: AbortController }>()

export class PoolClosed extends Error {
  constructor() {
    super('Worker admission closed')
  }
}

/** Runtime shutdown is permanent. A database close retires only its own generation. */
export function shutdownWorkerPool(runtime: object) {
  stopped.add(runtime)
  generations.get(runtime)?.controller.abort(new PoolClosed())
}

export function workerPoolStopped(runtime: object) {
  return stopped.has(runtime)
}

export function workerPoolLifetime(runtime: object, db: OrchestrationDb) {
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
