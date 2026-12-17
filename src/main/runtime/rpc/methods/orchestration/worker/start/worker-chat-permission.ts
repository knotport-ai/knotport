import type { AgentChatPermissionChoice } from '../../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { chatAsksNoApprovals } from '../../../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  requiresAsk,
  structuredAgentSessionImmediatePermission
} from '../../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { getStructuredAgentSessionHost } from '../../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  sessionCallerOf,
  type OrchestrationEntryCaller
} from '../../../../../orchestration/addressing/orchestration-caller-identity'

export type CoordinatorChatPermission = {
  agent: string
  mode: AgentChatPermissionChoice
}

export function snapshotCoordinatorChatPermission(
  caller: OrchestrationEntryCaller | undefined
): CoordinatorChatPermission | undefined {
  const session = sessionCallerOf(caller)
  return session && effectiveChatPermission(session.sessionId)
}

export function effectiveChatPermission(sessionId: string): CoordinatorChatPermission | undefined {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return undefined
  }
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return undefined
  }
  if (chatAsksNoApprovals(record.provider)) {
    const mode = requiresAsk(host.deps, sessionId)
      ? 'ask'
      : (host.deps.turnCeiling?.(sessionId) ?? 'full-access')
    return { agent: record.provider, mode }
  }
  // Read the current turn's execution limit, including temporary confinement, before checking acquisition.
  const effective = structuredAgentSessionImmediatePermission(host.deps, record)
  if (!effective) {
    return undefined
  }
  const { adapter } = host.deps
  const launch = host.reads.childLaunchPermissionMode(sessionId)
  const requiresAcquisition = adapter.permissionModeRequiresAcquisition?.(sessionId, effective)
  if (effective === 'own') {
    const pending = requiresAcquisition ?? (launch !== undefined && launch !== 'own')
    return { agent: record.provider, mode: pending ? 'ask' : effective }
  }
  const running = adapter.runningPermissionMode?.(sessionId) ?? launch
  const pending = requiresAcquisition === true || (running !== undefined && running !== effective)
  return { agent: record.provider, mode: pending ? 'ask' : effective }
}
