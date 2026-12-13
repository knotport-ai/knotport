import type { AgentSessionSwitchProviderResult } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { AgentSessionMutationEnvelope } from '../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { refuse } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'
import { queuedPickApprovalRefusal } from './structured-agent-session-provider-handoff'
import { sessionOwesWorkForProviderSwitch } from './structured-agent-session-provider-switch-commit'
import { ensureCommittedProviderSwitchDivider } from './structured-agent-session-provider-switch-divider'

export const finishWorkFirst = () => ({
  ok: false as const,
  refusal: refuse(
    'agent_session_operation_invalid',
    { reason: 'conversationCommandInFlight' },
    'Finish the current work and clear the queue before switching agents.'
  )
})

export async function idleSwitchWorkRefusal(
  context: StructuredAgentSessionMutationContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  agent: StructuredAgentId,
  /** A Bot Home stages behind its work, so only an unsettled lease or turn refuses. */
  stagesWhenBusy = false
) {
  if (
    record.lease.unreconciled ||
    record.lease.handoffStage !== null ||
    record.lastTurn?.outcome === 'unconfirmed' ||
    (!stagesWhenBusy &&
      ((!session.child && record.lease.claimStatus !== 'released') ||
        record.pendingProviderSwitch ||
        (await sessionOwesWorkForProviderSwitch(context, sessionId, session, true)) ||
        (await session.journal.queuedMessages.list()).length > 0))
  ) {
    return finishWorkFirst()
  }
  const approvalRefusal = queuedPickApprovalRefusal(agent, record)
  return approvalRefusal
    ? {
        ok: false as const,
        refusal: refuse(
          'agent_session_operation_invalid',
          { reason: 'pickDropsApprovals' },
          approvalRefusal
        )
      }
    : null
}

export async function replayIdleSwitch(
  context: StructuredAgentSessionMutationContext,
  { sessionId, clientOperationId }: AgentSessionMutationEnvelope
) {
  const record = context.deps.store.getRecord(sessionId)
  const event = record?.committedProviderSwitches?.find(
    (entry) => entry.operationId === clientOperationId
  )
  if (!record || !event) {
    return null
  }
  const journal = context.sessions.get(sessionId)?.journal
  if (journal && (await ensureCommittedProviderSwitchDivider(journal, record))) {
    context.publish(sessionId, journal)
  }
  return { agent: event.toProvider, applied: 'immediate' as const, options: event.options ?? {} }
}

function isReplayedSwitchResult(value: unknown): value is AgentSessionSwitchProviderResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'agent' in value &&
    typeof value.agent === 'string' &&
    'applied' in value &&
    (value.applied === 'immediate' ||
      value.applied === 'pending' ||
      value.applied === 'unchanged') &&
    'options' in value &&
    typeof value.options === 'object' &&
    value.options !== null
  )
}

export function readReplayedSwitchResult(
  value: unknown,
  fallbackAgent: StructuredAgentId
): AgentSessionSwitchProviderResult {
  return isReplayedSwitchResult(value)
    ? value
    : { agent: fallbackAgent, applied: 'unchanged', options: {} }
}

/** The request's fields that its operation fingerprint covers. */
export function switchProviderFields(params: {
  agent: StructuredAgentId
  idleOnly?: true
  whenBusy?: 'after-turn' | 'stop'
  options?: Readonly<Record<string, string>>
  permissionMode?: string
}) {
  return {
    agent: params.agent,
    ...(params.idleOnly ? { idleOnly: true } : {}),
    ...(params.whenBusy ? { whenBusy: params.whenBusy } : {}),
    ...(params.options && Object.keys(params.options).length > 0
      ? { options: params.options }
      : {}),
    ...(params.permissionMode ? { permissionMode: params.permissionMode } : {})
  }
}
