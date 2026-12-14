import type { StructuredAgentSessionDeliveryLoopDeps } from './structured-agent-session-delivery-loop-deps'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { structuredAgentSessionImmediatePermission } from '../options/structured-agent-session-launch-permission'
import {
  permissionWithinQueuedCeiling,
  queuedPermissionCeiling
} from '../options/structured-agent-session-queued-permission'
export function queuedPermissionCheck(
  deps: StructuredAgentSessionHostDeps,
  sessions: Map<string, StructuredAgentSessionHostSession>
): NonNullable<StructuredAgentSessionDeliveryLoopDeps['enforceQueuedPermission']> {
  return async (sessionId, submission) => {
    const journal = sessions.get(sessionId)?.journal
    const record = deps.store.getRecord(sessionId)
    if (!journal || !record) {
      return false
    }
    const body = await journal.reads.submissionBody(submission.clientMessageId)
    const card = submission.queuedMessageId
      ? await journal.queuedMessages.get(submission.queuedMessageId)
      : null
    const ceiling = queuedPermissionCeiling(
      body?.queuedPermissionCeiling,
      card?.targetSelection?.permissionMode
    )
    if (!ceiling) {
      return true
    }
    const current = structuredAgentSessionImmediatePermission(deps, record)
    const mode = permissionWithinQueuedCeiling(record.provider, current, ceiling)
    if (!mode) {
      throw new Error('This agent cannot honor the permission limit of the queued message.')
    }
    if (mode !== current) {
      await deps.store.replaceSessionOptions({
        sessionId,
        fence: record.lease.runtimeFence,
        permissionMode: mode,
        now: deps.now?.() ?? Date.now()
      })
    }
    return true
  }
}
