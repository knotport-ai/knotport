import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { recordStructuredAgentSessionOptionIntent } from '../options/structured-agent-session-option-intent'
import { isFloatingWorkspaceId } from '../../../../shared/workspace/identity/floating-workspace-worktree'
import type { AgentSessionAttachParams } from './structured-agent-session-attach'
import type {
  StructuredAgentSessionAttachContext,
  StructuredAgentSessionAttachOptions
} from './structured-agent-session-attach-context'
import type { StructuredAgentSessionAttachLock } from './structured-agent-session-attach-lock'

import '../operations/structured-agent-session-mutation-admission'
import { refuseAgentSessionMutation } from '../operations/structured-agent-session-mutation-refusals'
import { structuredAgentSessionConversationFence } from '../host/structured-agent-session-provider-child'
import { openConversationForWrite } from '../operations/structured-agent-session-send-preparation'
import { withAgentSessionCreatePhase } from '../../../observability/agent-session-instrumentation'

/** Ordinary recovery observes the old death proof before reservation can replace it. */
export async function prepareStructuredAgentSessionAttach(
  context: StructuredAgentSessionAttachContext,
  params: AgentSessionAttachParams,
  options: StructuredAgentSessionAttachOptions,
  lock: StructuredAgentSessionAttachLock
) {
  const sessionId = params.envelope.sessionId
  const recordPhase = options.recordPhase
  // Moving the fence requires rebaselining existing readers.
  let fenceBefore = context.sessions.has(sessionId)
    ? structuredAgentSessionConversationFence(context.deps.store, sessionId)
    : null
  const unreconciled = await withAgentSessionCreatePhase('reconcile_leases', recordPhase, () =>
    lock.wait(context.reconcileLeases(sessionId))
  )
  if (unreconciled) {
    return refuseAgentSessionMutation(unreconciled)
  }
  await withAgentSessionCreatePhase('resolve_recovery', recordPhase, () =>
    lock.wait(context.runtimeState.resolveRecovery(sessionId))
  )
  const probe = await withAgentSessionCreatePhase('probe_owner', recordPhase, () =>
    lock.wait(context.runtimeState.probeOwner(sessionId))
  )
  const { priorRecord, priorDeathEvidence, opened } = await lock.commit(async () => {
    let priorRecord = context.deps.store.getRecord(sessionId)
    const priorDeathEvidence = priorRecord?.lease.deathEvidence ?? null
    const opened =
      priorRecord && !context.sessions.has(sessionId)
        ? await openConversationForWrite(
            context.openConversation,
            params.envelope,
            context.deps.logger
          )
        : { ok: true as const }
    if (opened.ok && priorRecord && fenceBefore === null) {
      fenceBefore = structuredAgentSessionConversationFence(context.deps.store, sessionId)
    }
    // Retry missed Home updates inside the acquisition lane, before the child reads its mode.
    const { homePermission, toolFreeSession, store } = context.deps
    if (opened.ok && priorRecord && homePermission && !toolFreeSession?.(sessionId)) {
      const value = homePermission(priorRecord, priorRecord.provider)
      if (value && (value !== priorRecord.permissionMode || priorRecord.permissionPickId)) {
        const result = await recordStructuredAgentSessionOptionIntent(
          context.deps,
          {
            sessionId,
            fence: priorRecord.lease.runtimeFence,
            now: context.now,
            publish: () => context.publishStatus(sessionId)
          },
          { key: AGENT_CHAT_PERMISSION_MODE_OPTION_ID, value },
          { homePermissionCurrent: (latest) => homePermission(latest, latest.provider) === value }
        )
        if (!result.ok) {
          return { priorRecord, priorDeathEvidence, opened: result }
        }
        priorRecord = store.getRecord(sessionId)
      }
    }
    return { priorRecord, priorDeathEvidence, opened }
  })
  if (!opened.ok) {
    return opened
  }
  // Pinned when the host named a folder (an adopted sub-folder conversation) or the workspace floats.
  const launchDirectory = priorRecord
    ? undefined
    : (options.hostLaunchDirectory ??
      (isFloatingWorkspaceId(params.location.workspaceId)
        ? await lock.wait(
            Promise.resolve(context.deps.resolveWorkspacePath?.(params.location.workspaceId))
          )
        : undefined))
  if (!priorRecord && isFloatingWorkspaceId(params.location.workspaceId) && !launchDirectory) {
    throw new Error('floating_agent_session_launch_directory_unavailable')
  }
  return { ok: true as const, fenceBefore, priorRecord, priorDeathEvidence, probe, launchDirectory }
}
