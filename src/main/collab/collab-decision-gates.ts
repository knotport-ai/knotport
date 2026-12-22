// Decision gates on the tasks behind a conflict: once a worker rests, its task is not handed out
// again until the owner has decided. A running worker is held by its write checks instead.
import type { ConsensusGateRef, ConsensusParty } from '../../shared/collab/consensus-ledger'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'

export type GateQuestion = { question: string; options: string[] }

/** Null when the task is gone or finished: a gate would move a finished task back to blocked. */
function openGate(
  db: OrchestrationDb,
  taskId: string,
  gate: GateQuestion
): ConsensusGateRef | null {
  const task = db.getTask(taskId)
  if (!task || task.status === 'completed' || task.status === 'failed') {
    return null
  }
  const deferred: ConsensusGateRef = { taskId, gateId: null, state: 'deferred' }
  if (task.status === 'dispatched') {
    // Opening one now would end the running Dispatch under its worker.
    return deferred
  }
  try {
    return { taskId, gateId: db.createGate({ taskId, ...gate }).id, state: 'open' }
  } catch (error) {
    if (error instanceof OrchestrationError && error.code === 'task_not_startable') {
      return deferred
    }
    throw error
  }
}

/** Keeps gates that are already open and tries the rest, one per task the parties work on. */
export function openGatesForConflict(
  db: OrchestrationDb,
  parties: readonly ConsensusParty[],
  existing: readonly ConsensusGateRef[],
  gate: GateQuestion
): ConsensusGateRef[] {
  const taskIds = new Set([
    ...existing.map((entry) => entry.taskId),
    ...parties.flatMap((party) => (party.taskId ? [party.taskId] : []))
  ])
  return [...taskIds].flatMap((taskId) => {
    const open = existing.find((entry) => entry.taskId === taskId && entry.state === 'open')
    const next = open ?? openGate(db, taskId, gate)
    return next ? [next] : []
  })
}

export function resolveGatesForConflict(
  db: OrchestrationDb,
  gates: readonly ConsensusGateRef[],
  resolution: string
): void {
  for (const gate of gates) {
    if (gate.state !== 'open' || !gate.gateId) {
      continue
    }
    try {
      db.resolveGate(gate.gateId, resolution)
    } catch (error) {
      // Someone answered the gate directly first; their answer stands.
      console.warn('[collab] decision gate was already answered', error)
    }
  }
}

let retryDeferred: ((db: OrchestrationDb) => void) | null = null

export function setDeferredCollabGateRetry(retry: ((db: OrchestrationDb) => void) | null): void {
  retryDeferred = retry
}

/** Called on every coordinator tick; does nothing unless a gate is waiting for a worker to rest. */
export function retryDeferredCollabGates(db: OrchestrationDb): void {
  retryDeferred?.(db)
}
