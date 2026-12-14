import type { OrchestrationDb } from '../../db/orchestration-db'
import { currentRunCoordinatorKnotportSessionId } from '../../db/runs/run-coordinator-knotport-session'
import { isGroupTriggeredDispatch } from '../../../../bots/team-share/chat-tab-person'
import { isSessionTainted } from '../../../../security/taint-policy'

/** A new follow-up inherits custody only. Its own caller must requalify against the original chat. */
export function ordinaryRetainedWorkerInitiator(
  db: OrchestrationDb,
  input: {
    priorDispatchId: string
    worktreeId: string
    runId: string
    callerRoot: string
    callerSessionId: string
    handle: string
    paneKey: string
    incarnation: string
    currentCaller: () => boolean
  }
): (() => boolean) | undefined {
  const previous = db.getDispatchContextById(input.priorDispatchId)
  const run = db.getRun(input.runId)
  if (
    !previous ||
    !run ||
    previous.run_id !== run.id ||
    previous.creator_knotport_session_id !== input.callerRoot ||
    currentRunCoordinatorKnotportSessionId(run) !== input.callerRoot ||
    previous.assignee_handle !== input.handle ||
    previous.assignee_pane_key !== input.paneKey ||
    previous.process_incarnation !== input.incarnation ||
    db.getWorkerDispatch(previous.id)?.worktree_id !== input.worktreeId ||
    previous.starter_person !== 'owner' ||
    previous.creator_turn_source !== null ||
    db.isWorkerStopRequested(previous.id) ||
    isGroupTriggeredDispatch(db, previous)
  ) {
    return undefined
  }
  const generation = run.consumer_generation
  return () => {
    try {
      const active = db.getRun(run.id)
      return (
        !!active &&
        active.consumer_generation === generation &&
        currentRunCoordinatorKnotportSessionId(active) === input.callerRoot &&
        db.getDispatchContextById(input.priorDispatchId)?.task_id === previous.task_id &&
        db.getWorkerDispatch(previous.id)?.worktree_id === input.worktreeId &&
        !db.isWorkerStopRequested(previous.id) &&
        !isSessionTainted(input.callerSessionId) &&
        input.currentCaller()
      )
    } catch {
      return false
    }
  }
}
