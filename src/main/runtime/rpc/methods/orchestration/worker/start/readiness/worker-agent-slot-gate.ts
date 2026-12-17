import { tuiAgentDisplayName } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import {
  isWorkerQueuedForAgent,
  WORKER_QUEUED_FOR_AGENT_STAGE
} from '../../../../../../orchestration/db/worker-dispatch/worker-awaiting-agent-stage'
import { workerAgentPool } from '../../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import { PoolClosed } from '../../../../../../orchestration/workers/agent-slots/worker-agent-slots'
import { registerWorkerStartWait } from './worker-start-waits'

type SlotGateArgs = {
  runtime: KnotportRuntimeService
  agent: string
  setupStage: { db: OrchestrationDb; dispatchId: string }
  receipt: { runId: string; taskId: string; launch: unknown; mode: unknown; warning?: string }
  timeoutMs: number
  onHandedOver: (outcome: unknown) => void
  fail: (error: unknown, failedStage?: string) => Promise<unknown>
}

// Reserve before placement. Even an argv-capable terminal cannot fetch the brief while queued.
export function queueBehindAgentSlot(
  args: SlotGateArgs,
  launch: () => Promise<unknown>
): Promise<unknown> {
  const { db, dispatchId } = args.setupStage
  const pool = workerAgentPool(args.runtime)
  const { slots } = pool
  return new Promise((resolve, reject) => {
    let queued = false
    registerWorkerStartWait(
      dispatchId,
      async (signal) => {
        try {
          await slots.wait(args.agent, dispatchId, signal, () => {
            const receipt = queueReceipt(args, pool)
            db.recordWorkerStage({ dispatchId, stage: WORKER_QUEUED_FOR_AGENT_STAGE })
            queued = true
            resolve(receipt)
          })
          if (slots.closed || signal.aborted) {
            throw new PoolClosed()
          }
          if (queued && !isWorkerQueuedForAgent(db.getWorkerDispatch(dispatchId))) {
            return
          }
          // No await between checking the creator fence and entering placement. A stop
          // can commit while the reader is handing back a free slot.
          const creator = db.getDispatchContextById(dispatchId)?.creator_dispatch_id
          if (creator && db.isWorkerStopRequested(creator)) {
            throw new OrchestrationError(
              'worker_creator_stopped',
              'The parent worker stopped before this helper could start.'
            )
          }
          const outcome = await launch()
          if (queued) {
            args.onHandedOver(outcome)
          } else {
            resolve(outcome)
          }
        } catch (error) {
          if (slots.closed || error instanceof PoolClosed || signal.aborted) {
            if (!queued) {
              reject(new PoolClosed())
            }
            return slots.closed || pool.lifetime.aborted ? ('disposed' as const) : undefined
          }
          const capacity =
            error instanceof OrchestrationError && error.code.startsWith('worker_capacity_')
          if (!queued && !capacity) {
            reject(error)
            return
          }
          try {
            const outcome = await args.fail(error, capacity ? 'worker_capacity' : undefined)
            if (queued) {
              args.onHandedOver(outcome)
            } else {
              resolve(outcome)
            }
          } catch (failure) {
            if (!queued) {
              reject(failure)
            } else if (!slots.closed) {
              console.warn('[orchestration] Could not settle a queued worker start')
            }
          }
        }
        return undefined
      },
      pool.lifetime
    )
  })
}

function queueReceipt(
  args: SlotGateArgs,
  { slots, governor, accountCap }: ReturnType<typeof workerAgentPool>
) {
  const {
    agent,
    setupStage: { dispatchId }
  } = args
  const limit = Math.min(governor.effectiveLimit, accountCap())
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
    next: `Dispatch ${dispatchId} is queued: ${running} ${name} workers running, position ${position} in the account queue. Host limit ${governor.effectiveLimit}. Account limits and the single heavy slot also apply. Knotport hands it its task when a slot opens, and you're told when it reports. Carry on with other work or end your turn; starting this task again would only queue it twice.`
  }
}
