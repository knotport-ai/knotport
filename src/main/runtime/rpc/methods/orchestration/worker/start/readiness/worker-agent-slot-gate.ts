import { tuiAgentDisplayName } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { resolveMaxConcurrentWorkersPerAgent } from '../../../../../../../../shared/orchestration/workers/worker-agent-concurrency'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import {
  isWorkerQueuedForAgent,
  WORKER_QUEUED_FOR_AGENT_STAGE
} from '../../../../../../orchestration/db/worker-dispatch/worker-awaiting-agent-stage'
import type { WorkerAgentSlots } from '../../../../../../orchestration/workers/agent-slots/worker-agent-slots'
import { workerAgentSlots } from '../../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import { tearDownFailedWorkerStart } from './failed-worker-start-teardown'
import { registerWorkerStartWait } from './worker-start-waits'

type SlotGateArgs = {
  runtime: KnotportRuntimeService
  structuredSession: Parameters<typeof tearDownFailedWorkerStart>[0]['structuredSession']
  workerChat: boolean
  setupStage: { db: OrchestrationDb; dispatchId: string }
  receipt: { runId: string; taskId: string; launch: unknown; mode: unknown; warning?: string }
  timeoutMs: number
  onHandedOver: (outcome: unknown) => void
  fail: (error: unknown, failedStage?: string) => Promise<unknown>
}

/** The agent a fresh worker start runs, or undefined for one that reuses a terminal, chat or
 *  follow-up (those already hold their place). */
function freshStartAgent(db: OrchestrationDb, dispatchId: string): string | undefined {
  try {
    const worker = db.getWorkerDispatch(dispatchId)
    if (!worker || db.getDispatchContextById(dispatchId)?.follow_up_of_dispatch_id) {
      return undefined
    }
    const options: unknown = JSON.parse(worker.start_options)
    if (typeof options !== 'object' || options === null) {
      return undefined
    }
    const { agent, terminal }: { agent?: unknown; terminal?: unknown } = options
    return typeof agent === 'string' && !terminal ? agent : undefined
  } catch {
    // Unreadable start facts never hold a start back.
    return undefined
  }
}

/** A cap Knotport cannot read (no settings or database yet) never holds a start back. */
function admitsNow(slots: WorkerAgentSlots, agent: string, dispatchId: string): boolean {
  try {
    return slots.tryAdmit(agent, dispatchId)
  } catch {
    return true
  }
}

/** Past its agent's cap a placed start waits in line before its brief, so its agent makes no request
 *  yet (a structured agent does not even start); its caller gets this receipt at once. Null: go now. */
export function queueBehindAgentSlot(
  args: SlotGateArgs,
  handOver: () => Promise<unknown>
): unknown {
  const { db, dispatchId } = args.setupStage
  const agent = args.workerChat ? undefined : freshStartAgent(db, dispatchId)
  const slots = workerAgentSlots(args.runtime)
  if (!agent || admitsNow(slots, agent, dispatchId)) {
    return null
  }
  db.recordWorkerStage({ dispatchId, stage: WORKER_QUEUED_FOR_AGENT_STAGE })
  registerWorkerStartWait(dispatchId, async (signal) => {
    try {
      await slots.wait(agent, dispatchId, signal)
    } catch (error) {
      // Stopped while in line: the stop settled the Dispatch; release what placement made.
      await tearDownFailedWorkerStart({
        runtime: args.runtime,
        structuredSession: args.structuredSession,
        dispatchId,
        error
      }).catch(() => undefined)
      return
    }
    // A stop that raced the free slot already ended it.
    if (!isWorkerQueuedForAgent(db.getWorkerDispatch(dispatchId))) {
      return
    }
    args.onHandedOver(await handOver().catch((error: unknown) => args.fail(error)))
  })
  const limit = resolveMaxConcurrentWorkersPerAgent(args.runtime.requireStore().getSettings())
  const position = Math.max(1, slots.position(agent, dispatchId))
  const running = slots.running(agent)
  const name = tuiAgentDisplayName(agent) ?? agent
  return {
    runId: args.receipt.runId,
    taskId: args.receipt.taskId,
    dispatchId,
    state: 'starting',
    stage: WORKER_QUEUED_FOR_AGENT_STAGE,
    queue: { agent, position, running, limit },
    launch: args.receipt.launch,
    mode: args.receipt.mode,
    timeoutMs: args.timeoutMs,
    ...(args.receipt.warning ? { warning: args.receipt.warning } : {}),
    residualResources: [],
    nextCommands: [
      `knotport orchestration worker-show --dispatch ${dispatchId} --json`,
      `knotport orchestration worker-stop --dispatch ${dispatchId} --json`
    ],
    next: `Dispatch ${dispatchId} is queued: ${running} ${name} ${running === 1 ? 'worker is' : 'workers are'} running on this computer and ${limit} may run at once, so this start is number ${position} in line. Knotport hands it its task as soon as one of them finishes, and you're told when it reports. Carry on with other work or end your turn; starting this task again would only queue it twice.`
  }
}
