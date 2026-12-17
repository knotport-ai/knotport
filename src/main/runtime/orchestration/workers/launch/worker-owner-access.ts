import { dispatchActsForOwnerOnly, localOwnerOrigin } from '../../../../../shared/bots/bot-acts-for'
import { requiresAsk } from '../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { isGroupTriggeredDispatch, runStarter } from '../../../../bots/team-share/chat-tab-person'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isSessionTainted } from '../../../../security/taint-policy'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { DispatchContextRow } from '../../db/orchestration-records'

// Completing a Dispatch retires its process capability. Only the settled conversation survives.
function settledTranscript(db: OrchestrationDb, dispatch: DispatchContextRow): boolean {
  const worker = db.getWorkerDispatch(dispatch.id)
  if (!dispatch.completed_at || !worker) {
    return false
  }
  // A revocation already present before settlement is independent of that settlement.
  if (
    dispatch.capability_revoked_at !== null &&
    !(Date.parse(dispatch.capability_revoked_at) >= Date.parse(dispatch.completed_at))
  ) {
    return false
  }
  if (dispatch.status === 'completed') {
    // Direct completion retires assignment bookkeeping without a worker report.
    return (
      (worker.state === 'succeeded' && worker.stage === 'settled') ||
      (worker.state === 'abandoned' && worker.stage === 'assignment_settled')
    )
  }
  return dispatch.status === 'failed' && worker.state === 'failed' && worker.stage === 'settled'
}

export function ownerWorkerDispatch(
  db: OrchestrationDb,
  dispatch: DispatchContextRow | undefined,
  source: 'active' | 'transcript' = 'active'
): boolean {
  if (
    !dispatch ||
    runStarter(dispatch) !== 'owner' ||
    (source === 'transcript'
      ? !settledTranscript(db, dispatch)
      : dispatch.capability_revoked_at !== null) ||
    !dispatchActsForOwnerOnly(dispatch.acts_for) ||
    (dispatch.creator_turn_source === 'connector' && !dispatch.acts_for) ||
    db.isWorkerStopRequested(dispatch.id) ||
    isSessionTainted(dispatch.id) ||
    isGroupTriggeredDispatch(db, dispatch)
  ) {
    return false
  }
  const creator = dispatch.creator_knotport_session_id
  if (!creator) {
    return true
  }
  const asks = db.getBotConversationActsFor(creator)?.actsFor
  return !isSessionTainted(creator) && localOwnerOrigin(asks) !== 'restricted'
}

/** A terminal runs outside the chat host. Require the initiating chat to still be local and trusted. */
export function ownerTerminalDispatch(
  db: OrchestrationDb,
  dispatch: DispatchContextRow | undefined,
  source: 'active' | 'transcript' = 'active'
): boolean {
  return (
    ownerWorkerDispatch(db, dispatch, source) &&
    localTerminalCreator(dispatch?.creator_knotport_session_id)
  )
}

export function localTerminalCreator(creator: string | null | undefined) {
  if (!creator) {
    return true
  }
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(creator)
  return (
    record?.location.executionHostId === 'local' &&
    record.location.wslDistro === null &&
    !!host &&
    !requiresAsk(host.deps, creator)
  )
}
