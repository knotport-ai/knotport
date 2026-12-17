import { permissionWithinQueuedCeiling } from './structured-agent-session-queued-permission'
import type { StructuredAgentSessionAttachContext } from '../acquisition/structured-agent-session-attach-context'
import type { StructuredAgentSessionAttachLock } from '../acquisition/structured-agent-session-attach-lock'
import { continuingStructuredAgentSessionCompilerPermission } from '../delivery/structured-agent-session-handing-over'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentChatPermissionModes,
  savedChatPermissionMode
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { StructuredAgentSessionHostDeps } from '../host/structured-agent-session-host-types'

export type SessionPermissionPolicy = {
  /** A tool-free run (`toolFreeSession`) launches asking, whatever its chat chose. */
  toolFreeSession?: (sessionId: string) => boolean
  confinedSession?: (sessionId: string) => boolean
  homePermission?: (
    record: AgentSessionRecord,
    provider: string
  ) => AgentChatPermissionChoice | null
  turnCeiling?: (sessionId: string) => 'ask' | 'auto' | 'accept-edits' | undefined
  /** Knotport chose this chat's first mode (a worker's): refused Auto then starts in Ask, not failing. */
  autoFallsBackToAsk?: (sessionId: string) => boolean
  /** True when the installed CLI meets the launch floor and failed only Auto's version gate. */
  autoVersionFallback?: (agent: string, installed: string, minimum: string) => boolean
}

type PermissionReads = SessionPermissionPolicy & Pick<StructuredAgentSessionHostDeps, 'agents'>

export function requiresAsk(deps: SessionPermissionPolicy, sessionId: string) {
  return (
    sessionId.includes('-confined-') ||
    deps.confinedSession?.(sessionId) ||
    deps.toolFreeSession?.(sessionId)
  )
}

/** null for unregistered agents or agents without permission modes. */
export async function structuredAgentSessionLaunchPermission(
  deps: PermissionReads,
  record: Pick<AgentSessionRecord, 'sessionId' | 'provider' | 'permissionMode'>
): Promise<AgentChatPermissionChoice | null> {
  return structuredAgentSessionImmediatePermission(deps, record)
}

/** A synchronous admission read for providers whose modes need no model-catalog evidence. */
export function structuredAgentSessionImmediatePermission(
  deps: PermissionReads,
  record: Pick<AgentSessionRecord, 'sessionId' | 'provider' | 'permissionMode'>,
  purpose: 'execution' | 'submission' = 'execution'
): AgentChatPermissionChoice | null {
  const support = agentChatPermissionModes(record.provider)
  if (!support || !deps.agents.definition(record.provider)) {
    return null
  }
  if (requiresAsk(deps, record.sessionId)) {
    return 'ask'
  }
  const saved = savedChatPermissionMode(support, record.permissionMode)
  const ceiling = purpose === 'execution' && deps.turnCeiling?.(record.sessionId)
  return ceiling ? permissionWithinQueuedCeiling(record.provider, saved, ceiling) : saved
}

/** Only the exact live, positively unwritten input pins its acquisition compiler to Auto. */
export function structuredAgentSessionInputCompilerPermission(
  journal: Parameters<typeof continuingStructuredAgentSessionCompilerPermission>[0] | undefined,
  startedFor?: string
): 'auto' | undefined {
  return journal && startedFor
    ? continuingStructuredAgentSessionCompilerPermission(journal, startedFor)
    : undefined
}

/** Read the live continuation at invocation, before ordinary asynchronous launch resolution. */
export function structuredAgentSessionAttachPermission(
  context: Pick<StructuredAgentSessionAttachContext, 'deps' | 'sessions'>,
  options: { startedFor?: string },
  lock: Pick<StructuredAgentSessionAttachLock, 'wait'>
): (record: AgentSessionRecord) => Promise<AgentChatPermissionChoice | undefined> {
  return async (record) => {
    const pinned = structuredAgentSessionInputCompilerPermission(
      context.sessions.get(record.sessionId)?.journal,
      options.startedFor
    )
    if (pinned && !requiresAsk(context.deps, record.sessionId)) {
      const ceiling = context.deps.turnCeiling?.(record.sessionId)
      return ceiling
        ? (permissionWithinQueuedCeiling(record.provider, pinned, ceiling) ?? undefined)
        : pinned
    }
    return (
      (await lock.wait(structuredAgentSessionLaunchPermission(context.deps, record))) ?? undefined
    )
  }
}
