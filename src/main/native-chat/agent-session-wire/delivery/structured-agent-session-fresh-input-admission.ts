import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  LaunchToolsRefresh,
  StructuredAgentSessionDeliveryLoopDeps
} from './structured-agent-session-delivery-loop-deps'
import type { StructuredAgentSessionProviderChild } from '../host/structured-agent-session-host-types'
import { agentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../shared/agent-session/failures/agent-session-failure-words'
import { StructuredAgentSessionInputNotAdmitted } from './structured-agent-session-input-admission'
import type {
  StructuredAgentSessionAdmitHostInput,
  StructuredAgentSessionInputAdmission
} from './structured-agent-session-input-admission'

export function brokerReconnectRejection() {
  return {
    state: 'rejected' as const,
    ...agentSessionFailureWords(
      agentSessionFailureFact('brokerReconnect', { neverReachedAgent: true }),
      {
        surface: 'rejection'
      }
    )
  }
}

export async function accountSwitchRefreshDue(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'childOnOtherAccount' | 'retainedWork'>,
  sessionId: string,
  continuingId: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted || !deps.childOnOtherAccount) {
    return false
  }
  try {
    const other = await waitForPromiseWithSignal(deps.childOnOtherAccount(sessionId), signal)
    if (!other || signal?.aborted) {
      return false
    }
    const retained = deps.retainedWork
      ? await waitForPromiseWithSignal(deps.retainedWork(sessionId, continuingId), signal)
      : false
    return retained !== true
  } catch (error) {
    if (signal?.aborted) {
      return false
    }
    throw error
  }
}

export function createFreshInputAdmission(
  deps: StructuredAgentSessionDeliveryLoopDeps,
  sessionId: string,
  next: AgentJournalSubmission,
  getBinding: () => StructuredAgentSessionProviderChild,
  validate: (signal?: AbortSignal) => Promise<void>,
  toolsRefresh: () => Promise<LaunchToolsRefresh>
): StructuredAgentSessionAdmitHostInput {
  return async (enqueue, signal, prepare, kind = 'fresh') => {
    let admission: StructuredAgentSessionInputAdmission | undefined
    const invoked = deps.serialize(sessionId, async () => {
      await validate(signal)
      // Recheck before permission transitions too. A stale child may have become busy since
      // selection, or its capability may have expired while this input was being prepared.
      const mandatory = deps.adapter.brokerRefresh?.(sessionId)
      if (mandatory) {
        const status = await toolsRefresh()
        if (status === 'reconnect' || status === 'busy' || next.steerIntoTurnItemId) {
          throw new StructuredAgentSessionInputNotAdmitted(brokerReconnectRejection())
        }
        return { kind: 'acquire' as const, reason: 'tools' as const }
      }
      const body = kind === 'fresh' ? await prepare(getBinding().fence) : undefined
      await validate(signal)
      if ((await deps.enforceQueuedPermission?.(sessionId, next)) === false) {
        return { kind: 'acquire' as const, reason: 'permission' as const }
      }
      const mode = deps.immediatePermission?.(sessionId)
      if (
        mode &&
        (deps.adapter.permissionModeRequiresAcquisition?.(sessionId, mode) ??
          mode !== getBinding().permissionMode)
      ) {
        return { kind: 'acquire' as const, reason: 'permission' as const }
      }
      // Only optional tool changes may join work on the existing child.
      // Pending too: an outgrown kept child gets no input until it can be replaced.
      if ((await toolsRefresh()) !== 'not-due') {
        return { kind: 'acquire' as const, reason: 'tools' as const }
      }
      const retained = await deps.retainedWork?.(sessionId, next.clientMessageId)
      if (retained !== true && (await deps.childOnOtherAccount?.(sessionId))) {
        return { kind: 'acquire' as const, reason: 'account' as const }
      }
      await validate(signal)
      if (deps.adapter.brokerRefresh?.(sessionId)) {
        return { kind: 'acquire' as const, reason: 'tools' as const }
      }
      admission = enqueue(mode ?? 'own', retained === true, body)
      return admission
    })
    try {
      return await waitForPromiseWithSignal(invoked, signal)
    } catch (error) {
      // Enqueue is synchronous; Promise delivery must not turn an actual write into a withdrawal.
      if (admission?.kind === 'sent') {
        return admission
      }
      await validate(signal)
      throw error
    }
  }
}
