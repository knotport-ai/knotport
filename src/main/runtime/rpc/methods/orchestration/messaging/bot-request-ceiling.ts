import {
  dispatchActsForOwnerOnly,
  localOwnerOrigin
} from '../../../../../../shared/bots/bot-acts-for'
import type { Bot } from '../../../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { CallerPrivilegeCeiling } from '../../../../../bots/bot-request-policy'
import { requestAskersOf } from '../../../../../bots/bot-request-askers-of'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isOrdinaryOwnerHome } from '../../../../../security/ordinary-owner-authority'
import { getSessionTaintState } from '../../../../../security/taint-policy'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import { refuse, type ActingSender } from './bot-recipient'
import { botRequestRecord } from './bot-request-record'

export function localChat(runtime: KnotportRuntimeService, id: string, bot: Bot | null) {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord?.(id)
  return record &&
    (!bot ||
      (isOrdinaryOwnerHome(bot) &&
        record.location.workspaceId === folderWorkspaceKey(bot.folderWorkspaceId))) &&
    !host?.deps.toolFreeSession?.(id) &&
    runtime.isLocalOwnerChat?.(record)
    ? record
    : null
}

/** Only input restrictions travel. A Bot's creation defaults say nothing about its current chat. */
export function resolveSenderPrivilegeCeiling(
  runtime: KnotportRuntimeService,
  acting: ActingSender
): CallerPrivilegeCeiling | undefined {
  const { sessionId, turn } = acting
  let restrictedWorker = false
  if (acting.worker) {
    const db = runtime.getOrchestrationDb()
    const dispatch = db.getDispatchContextById(acting.worker)
    if (
      !dispatch ||
      dispatch.capability_revoked_at !== null ||
      db.isWorkerStopRequested(acting.worker)
    ) {
      refuse({
        code: 'bot_request_worker',
        message: 'The worker is stopped or its authority was revoked.'
      })
    }
    restrictedWorker =
      (dispatch.starter_person !== null && dispatch.starter_person !== 'owner') ||
      !dispatchActsForOwnerOnly(dispatch.acts_for) ||
      (dispatch.creator_turn_source === 'connector' && !dispatch.acts_for)
  }
  const taint = sessionId && getSessionTaintState(sessionId)
  const sender = acting.bot && runtime.bots.list().find((bot) => bot.id === acting.bot?.id)
  const record = sessionId && localChat(runtime, sessionId, sender ?? null)
  let confined =
    restrictedWorker ||
    localOwnerOrigin(requestAskersOf(turn)) !== 'owner' ||
    Boolean(sessionId && runtime.getSessionConfinementPolicy?.(sessionId)?.confined) ||
    Boolean(acting.bot && (!sender || !isOrdinaryOwnerHome(sender)))
  let tainted = Boolean(taint && taint.tainted)
  const reasons = new Set(taint ? taint.reasons : [])
  const host = getStructuredAgentSessionHost()
  let limited =
    !record ||
    record.permissionMode === 'ask' ||
    (host?.deps.adapter?.runningPermissionMode?.(record.sessionId) ??
      host?.reads?.childLaunchPermissionMode?.(record.sessionId)) === 'ask'
  for (const id of turn.requestIds) {
    const prior = botRequestRecord(runtime.getOrchestrationDb(), id)
    if (prior?.purpose === 'status' || !prior?.callerCeiling) {
      continue
    }
    const cap = prior.callerCeiling
    confined ||= !!cap.confined || cap.level === 'confined'
    tainted ||= !!cap.tainted
    for (const reason of cap.taintReasons ?? []) {
      if (reason.trim()) {
        reasons.add(reason)
      }
    }
    limited ||= cap.level !== 'full-access'
  }
  if (confined || tainted) {
    return {
      level: confined ? 'confined' : 'ask',
      ...(confined ? { confined: true } : {}),
      tainted: true,
      taintReasons: reasons.size ? [...reasons] : ['bot_handoff']
    }
  }
  return limited ? { level: 'ask' } : undefined
}
