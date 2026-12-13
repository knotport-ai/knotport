import type { AgentLaunchPreferences } from '../../../../../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { TuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent'
import {
  agentChatPermissionModes,
  savedChatPermissionMode
} from '../../../../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  minPrivilegeLevel,
  permissionModeFromPrivilegeLevel,
  privilegeLevelFromPermissionMode
} from '../../../../../../../bots/bot-request-policy'
import type { CoordinatorChatPermission } from '../worker-chat-permission'

/** Monotonically clamps a terminal worker's launch preferences against `parentPermission`. */
export function resolveTerminalWorkerLaunchPreferences(
  agent: TuiAgent,
  parentPermission: CoordinatorChatPermission | undefined,
  launchPreferences: AgentLaunchPreferences | undefined
): AgentLaunchPreferences | undefined {
  if (!parentPermission) {
    return launchPreferences
  }
  const support = agentChatPermissionModes(agent)
  const inheritedMode =
    parentPermission.mode === 'own' && parentPermission.agent !== agent
      ? 'ask'
      : parentPermission.mode
  const parentLevel = privilegeLevelFromPermissionMode(inheritedMode)
  const requestedMode = launchPreferences?.mode
  const effectiveLevel = requestedMode
    ? minPrivilegeLevel(
        parentLevel,
        privilegeLevelFromPermissionMode(requestedMode as CoordinatorChatPermission['mode'])
      )
    : parentLevel
  const effectiveChoice = permissionModeFromPrivilegeLevel(effectiveLevel)
  const mode = support ? savedChatPermissionMode(support, effectiveChoice) : effectiveChoice
  return {
    ...launchPreferences,
    mode
  }
}
