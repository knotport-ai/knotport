import {
  BOT_ITEM_READ_METHOD_NAMES,
  BOT_ITEM_WRITE_METHOD_NAMES
} from '../../../../shared/bots/bot-items'
import type { SessionCapabilityTokenPayload } from '../../../security/session-capability-token'
import { isSessionTainted } from '../../../security/taint-policy'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import type { RpcRequest } from '../core'

const discovery = new Set([
  'status.get',
  'repo.list',
  'worktree.ps',
  'worktree.list',
  'worktree.show',
  'worktree.lineageList',
  'folderWorkspace.list',
  'projectGroup.list',
  'bots.list',
  'bots.roster'
])
const chatCommands = new Set([
  ...BOT_ITEM_READ_METHOD_NAMES,
  ...BOT_ITEM_WRITE_METHOD_NAMES,
  'bots.findings.link',
  'bots.findings.list',
  'bots.findings.record',
  'bots.goals.archive',
  'bots.goals.list',
  'bots.goals.propose',
  'bots.goals.show',
  'bots.goals.suggest',
  'bots.goals.update',
  'bots.proposals.draft',
  'bots.proposals.list',
  'bots.proposals.withdraw',
  'bots.suggest',
  'orchestration.ask',
  'orchestration.callerShow',
  'orchestration.check',
  'orchestration.reply',
  'orchestration.send',
  'orchestration.taskList',
  'orchestration.taskUpdate'
])

/** Existing method handlers enforce target access after the signed principal is bound to a caller. */
export function permitsSessionToolRequest(
  request: RpcRequest,
  principal: SessionCapabilityTokenPayload,
  runtime: KnotportRuntimeService
): boolean {
  if (principal.actsFor !== 'owner' || principal.tainted || isSessionTainted(principal.sessionId)) {
    return false
  }
  if (discovery.has(request.method)) {
    return true
  }
  if (!chatCommands.has(request.method)) {
    return false
  }
  const evidence = request.orchestrationCompatibilityEvidence
  if (evidence?.host) {
    return false
  }
  if (evidence?.agentSessionId) {
    return evidence.agentSessionId === principal.sessionId
  }
  if (
    !evidence?.launchToken ||
    !evidence.terminalHandle ||
    !evidence.paneKey ||
    principal.principalKind !== 'worker'
  ) {
    return false
  }
  if (!runtime.verifyOrchestrationCompatibilityCaller(evidence)) {
    return false
  }
  const dispatch = runtime.getOrchestrationDb().getDispatchContextById(principal.sessionId)
  if (
    !dispatch ||
    dispatch.capability_revoked_at ||
    dispatch.completed_at ||
    dispatch.assignee_handle !== evidence.terminalHandle ||
    dispatch.assignee_pane_key !== evidence.paneKey
  ) {
    return false
  }
  if (request.method === 'orchestration.callerShow') {
    return true
  }
  const args = request.params
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return false
  }
  const params: Record<string, unknown> = { ...args }
  if (params.on || (params.run && params.run !== dispatch.run_id)) {
    return false
  }
  if (
    request.method === 'orchestration.taskUpdate' &&
    (!params.note || params.status || (params.id && params.id !== dispatch.task_id))
  ) {
    return false
  }
  if (!request.method.startsWith('orchestration.')) {
    return false
  }
  const caller =
    request.method === 'orchestration.check'
      ? params.terminal
      : request.method.startsWith('orchestration.task')
        ? params.callerTerminalHandle
        : params.from
  return (
    caller === dispatch.assignee_handle &&
    (!params.terminalPaneKey || params.terminalPaneKey === dispatch.assignee_pane_key) &&
    (!params.senderPaneKey || params.senderPaneKey === dispatch.assignee_pane_key)
  )
}
