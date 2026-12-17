import {
  newChatPermissionMode,
  newChatPermissionModeForSettings,
  type AgentChatPermissionChoice,
  type NewChatPermissionSettings
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { BOT_DEFAULT_PERMISSION_MODE, type Bot, type BotAgent } from '../../shared/bot-types'
import {
  permissionModeFromPrivilegeLevel,
  privilegeLevelFromPermissionMode,
  resolveEffectivePrivilegeCeiling,
  type CallerPrivilegeCeiling
} from './bot-request-policy'

/** Resolves the structured-chat permission mode for a bot session: confined non-owner/UCP sessions
 *  stay restricted (`'ask'`), explicit bot overrides are honored, unset (`null`/`undefined`,
 *  "Same as chats") inherits the user's configured global chat permission mode when settings are
 *  supplied, and any `permissionCeiling` monotonically attenuates the result. */
export function resolveBotSessionPermissionMode(
  agent: BotAgent,
  configuredPermissionMode: Bot['permissionMode'] | null,
  options?: {
    confined?: boolean
    settings?: NewChatPermissionSettings | null
    permissionCeiling?: CallerPrivilegeCeiling | null
  }
): AgentChatPermissionChoice | null {
  if (options?.confined || options?.permissionCeiling?.confined) {
    return newChatPermissionMode(agent, 'ask')
  }
  const baseChoice =
    configuredPermissionMode != null
      ? newChatPermissionMode(agent, configuredPermissionMode)
      : options?.settings
        ? newChatPermissionModeForSettings(agent, options.settings)
        : newChatPermissionMode(agent, BOT_DEFAULT_PERMISSION_MODE)
  if (!options?.permissionCeiling || baseChoice === null) {
    return baseChoice
  }
  const effective = resolveEffectivePrivilegeCeiling(
    options.permissionCeiling,
    privilegeLevelFromPermissionMode(baseChoice)
  )
  return newChatPermissionMode(agent, permissionModeFromPrivilegeLevel(effective.level))
}
