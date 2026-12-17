import { readSubmissionPermission } from '../delivery/structured-agent-session-queued-admission'
import { requiresAsk } from '../options/structured-agent-session-launch-permission'
import type { SwitchStructuredAgentSessionProviderParams } from './structured-agent-session-provider-switch'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  refuse,
  isAgentSessionRefusalError
} from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import {
  agentChatPermissionModes,
  savedChatPermissionMode
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import { queuedPermissionCeiling } from '../options/structured-agent-session-queued-permission'
import {
  queuedPickPermissionMode,
  queuedPickApprovalRefusal,
  resolveCompatiblePermissionMode
} from './structured-agent-session-provider-handoff'
import type { ProviderSwitchHostContext } from './structured-agent-session-provider-switch-commit'
import { holdClosedStructuredAgentSessionSends } from '../delivery/structured-agent-session-queued-pause'

type Journal = StructuredAgentSessionHostSession['journal']
export const switchPermissionRefusal = (message: string) => ({
  ok: false as const,
  refusal: refuse('agent_session_operation_invalid', { reason: 'pickDropsApprovals' }, message)
})

// Re-evaluate the Home on both agents. A submission can veto a fixed destination,
// but its ceiling is never the permission stored on the destination.
export function switchPermission(
  deps: StructuredAgentSessionHostDeps,
  record: AgentSessionRecord,
  agent: StructuredAgentId,
  explicit?: string,
  submissionLimit?: string
) {
  const { sessionId, provider } = record
  const confined = requiresAsk(deps, sessionId)
  const inherited = deps.homePermission?.(record, provider)
  const limit = confined ? 'ask' : queuedPermissionCeiling(submissionLimit, explicit)
  const refusal =
    queuedPickApprovalRefusal(agent, record) ??
    queuedPickApprovalRefusal(agent, {
      provider,
      permissionMode: limit ?? inherited ?? record.permissionMode
    })
  const support = agentChatPermissionModes(provider)
  const current = support
    ? savedChatPermissionMode(support, record.permissionMode)
    : record.permissionMode
  const target = deps.homePermission?.(record, agent) ?? inherited ?? current
  return { refusal, permissionMode: resolveCompatiblePermissionMode(agent, explicit, target) }
}

export async function resolveSwitchPermission(
  deps: StructuredAgentSessionHostDeps,
  record: AgentSessionRecord,
  params: SwitchStructuredAgentSessionProviderParams
) {
  const explicit =
    params.idleOnly && params.permissionMode
      ? queuedPickPermissionMode(params.agent, params.permissionMode, record.permissionMode)
      : params.permissionMode
  const initial = switchPermission(deps, record, params.agent, explicit)
  if (initial.refusal) {
    return switchPermissionRefusal(initial.refusal)
  }
  try {
    const accountHome =
      typeof params.accountHome === 'function'
        ? await params.accountHome(initial.permissionMode)
        : params.accountHome
    const latest = deps.store.getRecord(record.sessionId)
    if (!latest) {
      throw new Error('The chat disappeared during account lookup.')
    }
    const { refusal } = switchPermission(deps, latest, params.agent, explicit)
    return refusal ? switchPermissionRefusal(refusal) : { ok: true as const, accountHome, explicit }
  } catch (error) {
    if (isAgentSessionRefusalError(error)) {
      return { ok: false as const, refusal: error.refusal }
    }
    throw error
  }
}

export async function providerSwitchCheck(
  deps: StructuredAgentSessionHostDeps,
  journal: Journal,
  record: AgentSessionRecord,
  target: { provider: StructuredAgentId; permissionMode?: string; forSubmission?: string }
) {
  const { sessionId } = record
  const submission = target.forSubmission
    ? await journal.reads.submission(target.forSubmission)
    : null
  const limit = submission ? (await readSubmissionPermission(journal, submission)).limit : undefined
  const latest = deps.store.getRecord(sessionId)
  if (
    !latest ||
    latest.provider !== record.provider ||
    latest.lease.runtimeFence !== record.lease.runtimeFence
  ) {
    throw new Error('The chat changed during the provider switch.')
  }
  return switchPermission(deps, latest, target.provider, target.permissionMode, limit)
}

export async function cancelIncompatibleSwitch(
  context: ProviderSwitchHostContext,
  journal: Journal,
  latest: AgentSessionRecord,
  forSubmission?: string
) {
  const { sessionId } = latest
  if (forSubmission) {
    // Never run a refused pick on the outgoing provider.
    const held = await holdClosedStructuredAgentSessionSends(context.deps, sessionId, journal, {
      mark: 'settled',
      select: {
        only: { clientMessageId: forSubmission, fence: latest.lease.runtimeFence }
      }
    })
    if (!held) {
      throw new Error('The refused provider pick could not be held.')
    }
  }
  await context.deps.store.updateRecord(sessionId, {
    kind: 'clear-pending-provider-switch',
    now: context.now()
  })
  context.publishWorkChanged(sessionId)
  // A taken-back input must not fall through to the delivery step selected before the hold.
  return !!forSubmission
}
