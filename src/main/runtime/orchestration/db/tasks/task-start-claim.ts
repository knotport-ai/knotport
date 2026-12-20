import type { TaskRow } from '../orchestration-records'
import type { OrchestrationDb } from '../orchestration-db'
import { OrchestrationError } from '../../orchestration-error'
import { taskNotStartableError } from '../../coordinator/dispatch/task-dispatch-refusal'
import {
  harnessProfileKnobs,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'
import {
  getLiveRemotePlacement,
  retireRemotePlacement
} from '../remote-owned/remote-placement-hold'
import {
  getRemoteDispatch,
  isRemoteAttemptSettledForRetry
} from '../remote-owned/remote-dispatch-records'

export const RETRY_LIMIT_REACHED_CODE = 'retry_limit_reached'

/**
 * The one claim every start of a Task passes, inside its caller's write transaction: a start here,
 * or a start placed on a paired server (`onServer`). While a start is being placed on a server, its
 * reservation is the Task's claim and every other start is refused.
 */
export function claimTaskForStart(
  db: OrchestrationDb,
  task: TaskRow,
  start: {
    retryOf?: string
    onServer?: string
    retriesAttemptHere?: boolean
    harnessProfile?: HarnessProfile | null
    maxRetries?: number
    forceRetry?: boolean
    forceRetryReason?: string | null
  }
): { priorFailures: number } {
  const enforceRetryBound = (priorProfile?: HarnessProfile | null): void => {
    if (!start.retryOf) {
      return
    }
    const maxRetries =
      start.maxRetries ??
      harnessProfileKnobs(start.harnessProfile ?? priorProfile).maxVerificationRetries
    if (task.attempts >= maxRetries) {
      const reason = start.forceRetryReason?.trim()
      if (!(start.forceRetry === true && reason)) {
        throw new OrchestrationError(
          RETRY_LIMIT_REACHED_CODE,
          `Task ${task.id} reached the verification retry limit (${task.attempts}/${maxRetries}). Escalate the linked item to needs-you (--intent decision) or pass --force-retry --reason '<why>' to override. No effects were applied.`,
          {
            effectsApplied: false,
            taskId: task.id,
            retryOf: start.retryOf,
            attempts: task.attempts,
            maxRetries
          }
        )
      }
    }
  }
  const recordRetryAttempt = (): void => {
    if (start.retryOf) {
      db.db.prepare('UPDATE tasks SET attempts = attempts + 1 WHERE id = ?').run(task.id)
    }
  }
  const placement = getLiveRemotePlacement(db, task.id)
  if (placement?.state === 'reserved') {
    throw taskNotStartableError(
      db,
      `Task ${task.id} is ${task.status}; only a ready Task can start.`,
      task
    )
  }
  // A retry of an attempt that ran here is checked as a retry here, wherever it is placed.
  if (start.onServer !== undefined && !start.retriesAttemptHere) {
    // The server checks the rest of the retry chain on its own attempt; here it must be the Task's latest.
    if (
      start.retryOf !== undefined &&
      (placement?.environment_id !== start.onServer ||
        placement.dispatch_id !== start.retryOf ||
        !['failed', 'blocked'].includes(task.status))
    ) {
      throw taskNotStartableError(
        db,
        `Task ${task.id} cannot retry from Dispatch ${start.retryOf}.`,
        task,
        start.retryOf
      )
    }
    if (start.retryOf === undefined) {
      requireReadyTask(db, task)
    } else {
      enforceRetryBound()
      recordRetryAttempt()
    }
    return { priorFailures: 0 }
  }
  let priorFailures = 0
  const remotePrior =
    start.retryOf && placement?.dispatch_id === start.retryOf
      ? getRemoteDispatch(db, start.retryOf)
      : undefined
  if (remotePrior) {
    // The Task's latest attempt ran on a paired server: a retry here follows it by the same rule.
    if (
      !isRemoteAttemptSettledForRetry(remotePrior) ||
      !['failed', 'blocked'].includes(task.status)
    ) {
      throw taskNotStartableError(
        db,
        `Task ${task.id} cannot retry from Dispatch ${start.retryOf}.`,
        task,
        start.retryOf
      )
    }
    enforceRetryBound()
  } else if (start.retryOf) {
    const prior = db.getDispatchContextById(start.retryOf)
    const priorWorker = db.getWorkerDispatch(start.retryOf)
    const latest = db.getDispatchContext(task.id)
    if (prior?.task_id === task.id && prior.status === 'circuit_broken') {
      throw taskNotStartableError(
        db,
        `Task ${task.id} failed ${prior.failure_count} times, so Knotport will not retry it again (last error: ${prior.last_failure ?? 'unknown'}). Report the failure to the user instead of retrying.`,
        task,
        start.retryOf,
        prior.failure_count
      )
    }
    // Context-only Dispatches have no worker row; read settlement from the Dispatch itself.
    const priorSettled = priorWorker
      ? ['failed', 'stopped', 'abandoned'].includes(priorWorker.state)
      : prior?.status === 'failed'
    if (
      !prior ||
      prior.task_id !== task.id ||
      latest?.id !== prior.id ||
      // A later attempt on a paired server, not the local one named, is the Task's latest.
      placement?.dispatch_id != null ||
      !priorSettled ||
      // A worker that exited put its Task back to ready; retrying from it is retrying that attempt.
      !['failed', 'blocked', 'ready'].includes(task.status)
    ) {
      throw taskNotStartableError(
        db,
        `Task ${task.id} cannot retry from Dispatch ${start.retryOf}.`,
        task,
        start.retryOf
      )
    }
    enforceRetryBound(prior.harness_profile)
    // Only a retry chain inherits failures; a fresh start after a worker exit keeps its own count.
    priorFailures = prior.failure_count
  } else {
    requireReadyTask(db, task)
  }
  recordRetryAttempt()
  retireRemotePlacement(db, task.id)
  return { priorFailures }
}

function requireReadyTask(db: OrchestrationDb, task: TaskRow): void {
  if (task.status !== 'ready') {
    throw taskNotStartableError(
      db,
      `Task ${task.id} is ${task.status}; only a ready Task can start.`,
      task
    )
  }
}
