// A terminal worker whose terminal a daemon loss or reboot took, resumed once in its own conversation.

import { ordinaryOwnerBuild } from '../../../../security/ordinary-owner-authority'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { effectiveChatPermission } from '../../../rpc/methods/orchestration/worker/start/worker-chat-permission'
import { localTerminalCreator, ownerWorkerDispatch } from '../../workers/launch/worker-owner-access'
import { workerResumeRecipe } from '../../workers/launch/worker-resume-recipe'
import { isResumableTuiAgent } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  readWorkerResumeSession,
  type WorkerResumeSession
} from '../dispatch-context/worker-follow-up-lineage'
import { readWorkerPresence, type WorkerPresence } from '../worker-presence/worker-presence-store'
import type { OrchestrationDb } from '../orchestration-db'

/** Marks a Dispatch whose worker was resumed after a restart; a second loss is not resumed again. */
export const WORKER_RESTART_RESUMED_STAGE = 'restart_resumed'
/** A lost worker whose resume waits on a person, as a cut chat does with Resume work on restart off. */
export const WORKER_RESTART_OFFERED_STAGE = 'restart_offered'

export type WorkerRestartStage =
  | typeof WORKER_RESTART_RESUMED_STAGE
  | typeof WORKER_RESTART_OFFERED_STAGE

export type WorkerRestartResumeClaim = {
  dispatchId: string
  worktreeId: string
  session: WorkerResumeSession
  recovery: 'automatic' | 'explicit' | 'fresh'
  /** What the worker was doing when its terminal went: only `working` is asked to continue. */
  presence: Exclude<WorkerPresence, 'gone'> | null
}

/**
 * Claims an open Dispatch's one restart resume. Refuses a Dispatch already resumed once, one its
 * coordinator stopped or released, one still starting or already gone, and a conversation this
 * host cannot resume. The claim is durable before any agent starts, so a crash mid-resume never loops.
 */
export function claimWorkerRestartResume(
  db: OrchestrationDb,
  dispatchId: string,
  request: WorkerRestartStage | 'accept' = WORKER_RESTART_RESUMED_STAGE
) {
  db.db.exec('BEGIN IMMEDIATE')
  try {
    const open = readOpenWorkerRestart(db, dispatchId)
    const claim = open && readClaimable(db, open)
    const previouslyOffered = open?.worker.stage === WORKER_RESTART_OFFERED_STAGE
    if (!claim || (request === 'accept' && (!previouslyOffered || claim.recovery === 'fresh'))) {
      db.db.exec('COMMIT')
      return null
    }
    const offered =
      request !== 'accept' &&
      (previouslyOffered ||
        request === WORKER_RESTART_OFFERED_STAGE ||
        claim.recovery !== 'automatic')
    const stage = offered ? WORKER_RESTART_OFFERED_STAGE : WORKER_RESTART_RESUMED_STAGE
    // Claimed again at the same stage, it keeps the time it was first offered.
    db.db
      .prepare(
        `UPDATE worker_dispatches SET stage = ?, updated_at = datetime('now')
            WHERE dispatch_id = ? AND state = 'ready' AND stage IS NOT ?`
      )
      .run(stage, dispatchId, stage)
    db.db.exec('COMMIT')
    return { ...claim, offered, previouslyOffered }
  } catch (error) {
    db.db.exec('ROLLBACK')
    throw error
  }
}

/** The claim a lost worker's restart takes, logged; a failed read leaves today's outcome. */
export function claimLostWorkerRestart(
  db: OrchestrationDb | null,
  dispatchId: string,
  stage: WorkerRestartStage
) {
  try {
    const claim = db ? claimWorkerRestartResume(db, dispatchId, stage) : null
    if (claim) {
      console.info('[orchestration] holding a terminal worker for its restart resume', {
        dispatchId,
        presence: claim.presence,
        offered: claim.offered
      })
    }
    return claim
  } catch (error) {
    console.warn('[orchestration] claiming a worker restart resume failed', dispatchId, error)
    return null
  }
}

function readClaimable(
  db: OrchestrationDb,
  open: NonNullable<ReturnType<typeof readOpenWorkerRestart>>
): WorkerRestartResumeClaim | null {
  const { dispatch, resource, worker } = open
  const dispatchId = dispatch.id
  if (worker.stage === WORKER_RESTART_RESUMED_STAGE || !resource.worktree_id) {
    return null
  }
  const session = readWorkerResumeSession(resource)
  const presence = readWorkerPresence(db, dispatchId)?.presence ?? null
  if (
    !session ||
    !isResumableTuiAgent(session.agent) ||
    // A transcript is readable only on the host that recorded it.
    session.captureHostId !== LOCAL_EXECUTION_HOST_ID ||
    presence === 'gone'
  ) {
    return null
  }
  return {
    dispatchId,
    worktreeId: resource.worktree_id,
    session,
    presence,
    recovery: workerRecovery(session, dispatch.creator_knotport_session_id)
  }
}

/** The restart stage of an open Dispatch still waiting on, or resumed after, a restart. */
export function openWorkerRestartStage(db: OrchestrationDb, dispatchId: string): string | null {
  return readOpenWorkerRestart(db, dispatchId)?.worker.stage ?? null
}

/** An offered resume no person has taken or dismissed yet. */
export function isWorkerRestartOffered(db: OrchestrationDb, dispatchId: string): boolean {
  return openWorkerRestartStage(db, dispatchId) === WORKER_RESTART_OFFERED_STAGE
}

export type WorkerRestartOffer = WorkerRestartResumeClaim & {
  /** The task's own name, else its spec: what the person sees the worker as. */
  taskName: string
  offeredAt: number
}

// Only visit the indexed offer set. Reuse the claim checks so a later revocation also removes the offer.
export function listWorkerRestartOffers(db: OrchestrationDb): WorkerRestartOffer[] {
  return db.db
    .prepare(
      `SELECT w.dispatch_id, w.updated_at,
            COALESCE(NULLIF(t.display_name, ''), NULLIF(t.task_title, ''), t.spec) AS name
       FROM worker_dispatches w
       CROSS JOIN dispatch_contexts c ON c.id = w.dispatch_id
       CROSS JOIN tasks t ON t.id = c.task_id
      WHERE w.state IN ('starting', 'ready', 'start_unknown', 'stopping', 'stop_unknown')
        AND w.state='ready' AND w.stage=?`
    )
    .all(WORKER_RESTART_OFFERED_STAGE)
    .flatMap((row) => {
      const open = readOpenWorkerRestart(db, String(row.dispatch_id))
      const claim = open && readClaimable(db, open)
      return claim
        ? [
            {
              ...claim,
              taskName: typeof row.name === 'string' ? row.name : '',
              offeredAt: Date.parse(`${String(row.updated_at)}Z`) || Date.now()
            }
          ]
        : []
    })
}

/** A claimed resume may still start: its coordinator has not stopped or released the Dispatch since. */
export function isWorkerRestartResumeOpen(db: OrchestrationDb, dispatchId: string): boolean {
  return !!readOpenWorkerRestart(db, dispatchId)
}

function workerRecovery(
  session: WorkerResumeSession,
  creator: string | null
): WorkerRestartResumeClaim['recovery'] {
  const recipe = workerResumeRecipe(session)
  if (!recipe || !ordinaryOwnerBuild()) {
    return 'fresh'
  }
  // Early cold startup may still be installing the chat host. Spawn always requires its live evidence.
  if (
    creator &&
    getStructuredAgentSessionHost() &&
    (!localTerminalCreator(creator) ||
      (recipe.workerPermission !== 'ask' &&
        effectiveChatPermission(creator)?.mode !== 'full-access'))
  ) {
    return 'fresh'
  }
  return session.launchConfig?.workerPermission ? 'automatic' : 'explicit'
}

export function readOpenWorkerRestart(db: OrchestrationDb, dispatchId: string) {
  const dispatch = db.getDispatchContextById(dispatchId)
  const worker = db.getWorkerDispatch(dispatchId)
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
  return (dispatch?.status === 'pending' || dispatch?.status === 'dispatched') &&
    worker?.state === 'ready' &&
    resource?.ownership_state === 'owned' &&
    resource.release_state === 'not_requested' &&
    ownerWorkerDispatch(db, dispatch)
    ? { dispatch, worker, resource }
    : null
}

/** Points the Dispatch, its worker and its terminal resource at the terminal its agent resumed in. */
export function rebindRestartedWorkerTerminal(
  db: OrchestrationDb,
  params: {
    dispatchId: string
    handle: string
    paneKey: string
    processIncarnation: string
    hostScope?: string | null
  }
): boolean {
  db.db.exec('BEGIN IMMEDIATE')
  try {
    if (!readOpenWorkerRestart(db, params.dispatchId)) {
      db.db.exec('COMMIT')
      return false
    }
    db.db
      .prepare(
        `UPDATE dispatch_contexts
            SET assignee_handle = ?, assignee_pane_key = ?, process_incarnation = ?,
                host_scope = COALESCE(?, host_scope), consumer_generation = consumer_generation + 1
          WHERE id = ?`
      )
      .run(
        params.handle,
        params.paneKey,
        params.processIncarnation,
        params.hostScope ?? null,
        params.dispatchId
      )
    db.db
      .prepare(
        `UPDATE worker_dispatches SET agent_terminal_handle = ?, updated_at = datetime('now')
          WHERE dispatch_id = ?`
      )
      .run(params.handle, params.dispatchId)
    const resource = db.db
      .prepare(
        `UPDATE worker_terminal_resources
            SET terminal_handle = ?, pane_key = ?, process_incarnation = ?,
                endpoint_incarnation = ?, host_scope = COALESCE(?, host_scope),
                updated_at = datetime('now')
          WHERE owner_dispatch_id = ? AND ownership_state = 'owned'
            AND release_state = 'not_requested'`
      )
      .run(
        params.handle,
        params.paneKey,
        params.processIncarnation,
        params.processIncarnation,
        params.hostScope ?? null,
        params.dispatchId
      )
    // A release that began meanwhile owns the terminal: the Dispatch keeps its lost one.
    if (Number(resource.changes) === 0) {
      db.db.exec('ROLLBACK')
      return false
    }
    // Mail the lost terminal never acknowledged is delivered again to the resumed one.
    db.fenceUnacknowledgedMailboxDeliveries(`dispatch:${params.dispatchId}`)
    db.db.exec('COMMIT')
  } catch (error) {
    db.db.exec('ROLLBACK')
    throw error
  }
  // Committed: open islands that count this worker from another chat look at its new pane. Outside
  // the transaction's error path, and a listener's error never undoes the committed rebind.
  try {
    db.crewChanges.notify(new Set(['assignments']))
  } catch {
    // The next change or read shows the new pane.
  }
  return true
}
