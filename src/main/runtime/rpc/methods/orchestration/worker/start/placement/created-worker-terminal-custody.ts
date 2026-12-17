import type { WorkerLaunchBinding } from '../../../../../../orchestration/workers/launch/worker-launch-plan'
import { ownerTerminalDispatch } from '../../../../../../orchestration/workers/launch/worker-owner-access'
import { effectiveChatPermission } from '../worker-chat-permission'
import type { ReopenedWorker } from '../../follow-up/worker-follow-up-placement'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import {
  sameWorkerPane,
  verifyWorkerPane,
  workerTerminalAuthority
} from '../../../../../../orchestration/workers/launch/worker-resume-custody'

export type WorkerTerminalStage = {
  db: OrchestrationDb
  dispatchId: string
  worktreeId: string
  terminalHandle: string
  resumedPane?: ReopenedWorker['resumedPane']
  launchBinding?: WorkerLaunchBinding
}

/** Check the process created for this start again after the readiness wait. */
export function checkedWorkerAuthority(
  runtime: KnotportRuntimeService,
  stage: WorkerTerminalStage,
  phase: 'created' | 'handover'
) {
  const { resumedPane, launchBinding, terminalHandle, db, dispatchId, worktreeId } = stage
  const authority = workerTerminalAuthority(runtime, terminalHandle)
  if (!authority) {
    throw new Error('stable_pane_required')
  }
  if (resumedPane && !sameWorkerPane(resumedPane, authority)) {
    throw new Error('worker_pane_changed')
  }
  if (!resumedPane && !launchBinding) {
    return authority
  }
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
  if (
    phase === 'handover' &&
    (!resource ||
      resource.ownership_state !== 'owned' ||
      (resource.release_state !== 'not_requested' && resource.release_state !== 'retained') ||
      resource.pane_key !== authority.paneKey ||
      resource.process_incarnation !== authority.processIncarnation)
  ) {
    throw new Error('worker_custody_changed')
  }
  try {
    if (resumedPane) {
      verifyWorkerPane(runtime, resumedPane.custody, worktreeId, authority.paneKey)
    } else if (launchBinding) {
      const dispatch = db.getDispatchContextById(dispatchId)
      const parent = dispatch?.creator_knotport_session_id
      if (
        !ownerTerminalDispatch(db, dispatch) ||
        runtime.getLaunchStatementForPaneKey(authority.paneKey, launchBinding.agent)
          ?.workerPermission !== launchBinding.mode ||
        (parent &&
          launchBinding.mode === 'full-access' &&
          effectiveChatPermission(parent)?.mode !== 'full-access')
      ) {
        throw new Error('worker_launch_authority_changed')
      }
    }
    return authority
  } catch (error) {
    if (sameWorkerPane(authority, workerTerminalAuthority(runtime, terminalHandle))) {
      void runtime.closeTerminal(terminalHandle).catch(() => undefined)
    }
    throw error
  }
}

/** Record created PTY custody before boot so user input can revoke ownership before worker-release cleanup.
 * Dispatch authority still waits for readiness; reused caller panes and structured sessions have no custody gap. */
export function recordCreatedWorkerTerminalCustody(
  runtime: KnotportRuntimeService,
  stage: WorkerTerminalStage,
  created: boolean
): void {
  if (!created) {
    return
  }
  const authority = checkedWorkerAuthority(runtime, stage, 'created')
  stage.db.recordCreatedWorkerTerminalCustody({
    dispatchId: stage.dispatchId,
    handle: stage.terminalHandle,
    paneKey: authority.paneKey,
    processIncarnation: authority.processIncarnation,
    worktreeId: stage.worktreeId,
    hostScope: authority.hostScope ?? null
  })
}
