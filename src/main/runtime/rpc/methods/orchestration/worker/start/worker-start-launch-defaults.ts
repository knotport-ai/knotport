import { limitedWorkerAgentFallback } from '../../../../../../providers/failover/worker-start-agent-choice'
import type { KnotportRuntimeService } from '../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../orchestration/db/orchestration-db'
import type { WorkerStartInput } from './worker-start-input'
import { withRetryWorkerLaunchDefaults } from './worker-retry-launch-defaults'

/** A fresh start's launch: what a retry inherits, then moved off an agent this host just saw out of
 *  quota, throttling or failing to start (a retry of a limited worker included), with the reason. */
export async function withWorkerStartLaunchDefaults(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  taskId: string | undefined,
  params: WorkerStartInput
): Promise<WorkerStartInput> {
  const launch = await withRetryWorkerLaunchDefaults(runtime, db, taskId, params)
  // A paired server runs its own accounts, and a reused terminal keeps the agent it runs.
  if (launch.on || launch.terminal || !launch.agent) {
    return launch
  }
  const fallback = await limitedWorkerAgentFallback(runtime, launch.agent).catch(() => null)
  return fallback
    ? {
        ...launch,
        agent: fallback.agent,
        model: undefined,
        effort: undefined,
        inheritedLaunchPreferences: false,
        agentFallbackWarning: fallback.warning
      }
    : launch
}
