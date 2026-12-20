import { lazyZodSchema } from '../schema/lazy-zod-schema'
import * as z from 'zod'
import { MAX_CONCURRENT_WORKERS_PER_AGENT_DEFAULT } from '../orchestration/workers/worker-agent-concurrency'
import { NESTED_WORKER_MAX_DEPTH_DEFAULT } from '../orchestration/workers/nested-worker-depth'

// Every worker limit and permission is host-owned and writable only by a paired desktop.
const schema = lazyZodSchema(() =>
  z.object({
    nestedWorkerMaxDepth: z.number().int().min(1),
    maxConcurrentWorkersPerAgent: z.number().int().min(1),
    adaptiveWorkerConcurrency: z.boolean(),
    maxConcurrentWorkers: z.number().int().min(0).max(256),
    orchestrationWorkerAutoReleaseEnabled: z.boolean(),
    // The host that runs a worker answers its permission prompts, so the value must live there.
    orchestrationCoordinatorApprovalsEnabled: z.boolean()
  })
)

const defaults = {
  nestedWorkerMaxDepth: NESTED_WORKER_MAX_DEPTH_DEFAULT,
  maxConcurrentWorkersPerAgent: MAX_CONCURRENT_WORKERS_PER_AGENT_DEFAULT,
  adaptiveWorkerConcurrency: false,
  maxConcurrentWorkers: 0,
  orchestrationWorkerAutoReleaseEnabled: true,
  orchestrationCoordinatorApprovalsEnabled: false
} satisfies z.output<typeof schema>

export const workerSettings = { schema, defaults }

const schedulingKeys = ['maxConcurrentWorkers', 'adaptiveWorkerConcurrency'] as const
type WorkerSettings = Partial<z.output<typeof schema>>

/** Reject each malformed field independently. Never replace a good stored cap on a partial write. */
export function sanitizeWorkerSettings(update: WorkerSettings) {
  for (const key of schedulingKeys) {
    if (key in update && !schema.shape[key].safeParse(update[key]).success) {
      delete update[key]
    }
  }
}

export function loadedWorkerSettings(settings: WorkerSettings = {}) {
  const normalized = {
    maxConcurrentWorkers: settings.maxConcurrentWorkers,
    adaptiveWorkerConcurrency: settings.adaptiveWorkerConcurrency
  }
  sanitizeWorkerSettings(normalized)
  return {
    maxConcurrentWorkers: normalized.maxConcurrentWorkers ?? 0,
    adaptiveWorkerConcurrency: normalized.adaptiveWorkerConcurrency ?? false
  }
}
