import {
  newChatPermissionMode,
  newChatPermissionModeForSettings,
  type AgentChatPermissionChoice,
  type NewChatPermissionSettings
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  BOT_DEFAULT_PERMISSION_MODE,
  isBotAgent,
  type Bot,
  type BotAgent
} from '../../shared/bot-types'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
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

/** A resumed owner chat keeps its saved mode, including older records with no mode.
 *  Creation defaults never replace an existing choice. Confinement can only attenuate. */
export function resolveReconciledBotSessionPermissionMode(input: {
  agent: BotAgent
  storedPermissionMode: string | undefined
  confined?: boolean
}): AgentChatPermissionChoice | null {
  if (!input.confined) {
    return null
  }
  const confinedMode = newChatPermissionMode(input.agent, 'ask')
  return confinedMode !== input.storedPermissionMode ? confinedMode : null
}

export type PermissionReconcileHost = {
  deps: {
    store: Partial<Pick<AgentSessionRecordStore, 'getRecord' | 'replaceSessionOptions'>>
    toolFreeSession?: (sessionId: string) => boolean
  }
}

/** Reasserts confinement on an existing Bot session before opening or sending. */
export async function reconcileResumedBotSessionPermissionMode(input: {
  runtime: Pick<KnotportRuntimeService, 'getSessionConfinementPolicy'>
  host: PermissionReconcileHost
  sessionId: string
  confined?: boolean
}): Promise<AgentChatPermissionChoice | null> {
  const { runtime, host, sessionId } = input
  const store = host.deps.store
  if (!store.getRecord || !store.replaceSessionOptions) {
    return null
  }
  const record = store.getRecord(sessionId)
  if (!record || !isBotAgent(record.provider)) {
    return null
  }
  const isConfined =
    input.confined === true ||
    sessionId.includes('-confined-') ||
    runtime.getSessionConfinementPolicy?.(sessionId)?.confined === true ||
    host.deps.toolFreeSession?.(sessionId) === true
  const nextMode = resolveReconciledBotSessionPermissionMode({
    agent: record.provider,
    storedPermissionMode: record.permissionMode,
    confined: isConfined
  })
  if (!nextMode) {
    return null
  }
  await store.replaceSessionOptions({
    sessionId,
    fence: record.lease.runtimeFence,
    permissionMode: nextMode,
    now: Date.now()
  })
  return nextMode
}

export function createBotHomePermissionReconciler(
  runtime: Pick<KnotportRuntimeService, 'getSessionConfinementPolicy'>
) {
  return async (
    host: PermissionReconcileHost,
    _bot: Pick<Bot, 'permissionMode'>,
    sessionId: string
  ): Promise<void> => {
    await reconcileResumedBotSessionPermissionMode({ runtime, host, sessionId })
  }
}
