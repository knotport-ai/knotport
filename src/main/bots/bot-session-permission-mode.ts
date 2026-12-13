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

const MAX_EXPLICIT_PICK_SESSIONS = 1024
const explicitPermissionPickSessions = new Set<string>()

/** Records that a user explicitly switched this session's permission mode in the current run. */
export function markExplicitSessionPermissionModePick(sessionId: string): void {
  if (explicitPermissionPickSessions.size >= MAX_EXPLICIT_PICK_SESSIONS) {
    const oldest = explicitPermissionPickSessions.values().next().value
    if (oldest !== undefined) {
      explicitPermissionPickSessions.delete(oldest)
    }
  }
  explicitPermissionPickSessions.add(sessionId)
}

export function hasExplicitSessionPermissionModePick(sessionId: string): boolean {
  return explicitPermissionPickSessions.has(sessionId)
}

export function clearExplicitSessionPermissionModePick(sessionId?: string): void {
  if (sessionId === undefined) {
    explicitPermissionPickSessions.clear()
  } else {
    explicitPermissionPickSessions.delete(sessionId)
  }
}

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

/** Pure decision for reconciling a resumed Bot session's stored permission mode.
 *  - Confined sessions ALWAYS enforce `'ask'` (returning `'ask'` if stored mode drifted).
 *  - Unconfined owner sessions with unset or `'full-access'` bot config reconcile stale `'ask'`
 *    (or unset) records to `'full-access'`, unless the user explicitly picked a mode for this session.
 *  - Explicit `bot.permissionMode === 'ask'` is preserved strictly. */
export function resolveReconciledBotSessionPermissionMode(input: {
  agent: BotAgent
  configuredPermissionMode: Bot['permissionMode']
  storedPermissionMode: string | undefined
  confined?: boolean
  hasExplicitSessionPick?: boolean
}): AgentChatPermissionChoice | null {
  if (input.confined) {
    const confinedMode = newChatPermissionMode(input.agent, 'ask')
    if (confinedMode && input.storedPermissionMode !== confinedMode) {
      return confinedMode
    }
    return null
  }
  if (input.hasExplicitSessionPick) {
    return null
  }
  if (
    input.configuredPermissionMode !== undefined &&
    input.configuredPermissionMode !== 'full-access'
  ) {
    return null
  }
  const desired = resolveBotSessionPermissionMode(input.agent, input.configuredPermissionMode, {
    confined: false
  })
  if (desired !== 'full-access') {
    return null
  }
  if (input.storedPermissionMode === undefined || input.storedPermissionMode === 'ask') {
    return 'full-access'
  }
  return null
}

type PermissionReconcileHost = {
  deps: {
    store: Partial<
      Pick<AgentSessionRecordStore, 'getConversation' | 'getRecord' | 'replaceSessionOptions'>
    >
    toolFreeSession?: (sessionId: string) => boolean
  }
}

/** Reconciles stale `'ask'` permission mode on a resumed owner Bot session before opening or sending. */
export async function reconcileResumedBotSessionPermissionMode(input: {
  runtime: Pick<KnotportRuntimeService, 'getSessionConfinementPolicy'>
  host: PermissionReconcileHost
  bot: Pick<Bot, 'permissionMode'>
  sessionId: string
  confined?: boolean
}): Promise<AgentChatPermissionChoice | null> {
  const { runtime, host, bot, sessionId } = input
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
    configuredPermissionMode: bot.permissionMode,
    storedPermissionMode: record.permissionMode,
    confined: isConfined,
    hasExplicitSessionPick: hasExplicitSessionPermissionModePick(sessionId)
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
    bot: Pick<Bot, 'permissionMode'>,
    sessionId: string
  ): Promise<void> => {
    await reconcileResumedBotSessionPermissionMode({ runtime, host, bot, sessionId })
  }
}
