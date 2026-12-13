import type { OrchestrationEntryCaller } from '../../../../../../orchestration/addressing/orchestration-caller-identity'
import { sessionCallerOf } from '../../../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'

/** Default maximum concurrent active workers permitted per Run/Bot to stop runaway fan-out. */
export const MAX_ACTIVE_WORKERS_DEFAULT = 8

/** Confined non-owner sessions cannot dispatch workers. */
export function assertCallerMayDispatchWorker(
  runtime: Pick<KnotportRuntimeService, 'getSessionConfinementPolicy'>,
  caller: OrchestrationEntryCaller | undefined
): void {
  const callerSessionId = sessionCallerOf(caller)?.sessionId
  if (callerSessionId && runtime.getSessionConfinementPolicy?.(callerSessionId)?.confined) {
    throw new OrchestrationError(
      'permission_denied',
      'Confined non-owner sessions cannot start workers. No effects were applied.',
      { effectsApplied: false }
    )
  }
}

type ActiveDispatchCounter = { countActiveDispatchesForRun: (runId: string) => number }

/** Enforces the per-Run concurrent active worker breadth cap before starting a new worker. */
export function assertActiveWorkerBreadthLimit(
  db: ActiveDispatchCounter,
  runId: string,
  maxActiveWorkers: number = MAX_ACTIVE_WORKERS_DEFAULT
): void {
  const activeCount = db.countActiveDispatchesForRun(runId)
  if (activeCount >= maxActiveWorkers) {
    throw new OrchestrationError(
      'worker_limit_exceeded',
      `Run ${runId} already has ${activeCount} active workers (limit: ${maxActiveWorkers}). Wait for a worker to finish or stop one before starting another. No effects were applied.`,
      { effectsApplied: false }
    )
  }
}

/** Wraps `bindRun` so non-follow-up worker starts check the active breadth cap before binding. */
export function bindRunWithinBreadthLimit<R extends { id: string }>(
  db: ActiveDispatchCounter,
  bindRun: () => { run: R },
  isFollowUp: boolean
): () => R {
  return () => {
    const run = bindRun().run
    if (!isFollowUp) {
      assertActiveWorkerBreadthLimit(db, run.id)
    }
    return run
  }
}
