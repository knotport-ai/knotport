import { captureOrdinaryOwnerDelegation } from '../../../../security/ordinary-owner-delegation'
import { currentPairedOwnerExecution } from '../../../../security/paired-owner-execution'
import { isGroupTriggeredDispatch } from '../../../../bots/team-share/chat-tab-person'
import {
  ordinaryOwnerBuild,
  reserveOrdinaryWorkerLaunch,
  takeOrdinaryStructuredWorkerReservation
} from '../../../../security/ordinary-owner-execution'
import type { StructuredWorkerIdentity } from '../../terminal-authority/structured-sessions/structured-worker-identity'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { GithubWorkerRpcCaller } from './worker-github-authority'

export function ordinaryWorkerInitiator(caller: GithubWorkerRpcCaller | undefined) {
  if (!caller || !ordinaryOwnerBuild()) {
    return undefined
  }
  const paired = caller.pairedOwnerExecution
  if (
    paired &&
    caller.caller?.kind === 'paired-device' &&
    !caller.caller.agent &&
    caller.caller.deviceId === paired.deviceId &&
    !caller.agentPrincipal &&
    !caller.orchestrationCaller &&
    currentPairedOwnerExecution(paired)
  ) {
    return () => currentPairedOwnerExecution(paired)
  }
  if (
    (caller.callerScope && caller.callerScope.kind !== 'owner') ||
    caller.orchestrationCaller?.kind === 'peer'
  ) {
    return undefined
  }
  if (caller.caller?.kind === 'desktop' && !caller.agentPrincipal && !caller.orchestrationCaller) {
    return () => true
  }
  const principal = caller.agentPrincipal
  if (caller.caller?.kind === 'agent-session' && caller.agentBrokerChannel && principal) {
    // Only a live delegated turn can start a worker. The worker it started then follows that
    // turn's pinned owner proof: its agent may come up after the creating turn has ended, the
    // creating chat has taken its next input, or its provider child has been released.
    return captureOrdinaryOwnerDelegation(principal)?.current
  }
  return undefined
}

export function retainOrdinaryWorkerLaunch(
  db: OrchestrationDb,
  dispatchId: string,
  current: () => boolean,
  permitsTerminalMode?: (mode: 'ask' | 'full-access') => boolean
): void {
  reserveOrdinaryWorkerLaunch(
    dispatchId,
    () => {
      const row = db.getDispatchContextById(dispatchId)
      const asks: unknown = row?.acts_for ? JSON.parse(row.acts_for) : null
      const ownerOnly =
        asks === null ||
        (Array.isArray(asks) &&
          asks.length > 0 &&
          asks.every(
            (asker: unknown) =>
              asker !== null &&
              typeof asker === 'object' &&
              'kind' in asker &&
              asker.kind === 'owner'
          ))
      return Boolean(
        row &&
        (row.status === 'pending' || row.status === 'dispatched') &&
        row.starter_person === 'owner' &&
        row.capability_revoked_at === null &&
        row.creator_turn_source === null &&
        ownerOnly &&
        !db.isWorkerStopRequested(dispatchId) &&
        !isGroupTriggeredDispatch(db, row) &&
        current()
      )
    },
    () => {
      const result = db.db
        .prepare(
          `UPDATE worker_dispatches
         SET start_options = json_set(start_options, '$.ordinaryOwnerTerminal', json('true'))
         WHERE dispatch_id = ? AND state = 'starting'`
        )
        .run(dispatchId)
      if (result.changes !== 1) {
        throw new Error('The worker no longer has current terminal launch authority')
      }
    },
    permitsTerminalMode
  )
}

/** The Dispatch must already name the local worker incarnation that will receive this brief. */
export function bindOrdinaryStructuredWorkerBrief(
  db: OrchestrationDb,
  dispatchId: string,
  worker: StructuredWorkerIdentity
): (() => boolean) | undefined {
  const reservation = takeOrdinaryStructuredWorkerReservation(dispatchId)
  if (!reservation || worker.hostScope.kind !== 'local') {
    return undefined
  }
  const current = () => {
    try {
      const row = db.getDispatchContextById(dispatchId)
      return (
        row?.assignee_knotport_session_id === worker.sessionId &&
        row.assignee_handle === worker.handle &&
        row.assignee_pane_key === worker.paneKey &&
        row.process_incarnation === worker.processIncarnation &&
        db.getLatestDispatchForTerminal(worker.handle, worker.paneKey)?.id === dispatchId &&
        reservation()
      )
    } catch {
      return false
    }
  }
  return current() ? current : undefined
}
