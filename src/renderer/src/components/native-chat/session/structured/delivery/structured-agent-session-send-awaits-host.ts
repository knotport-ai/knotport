import type { AgentJournalCursor } from '../../../../../../../shared/agent-session/journal/agent-session-journal-identity'
import { structuredAgentSessionReadCoversSend } from '../../../../../../../shared/agent-session/requests/structured-agent-session-send-settlement'
import type { StructuredAgentSessionPendingSend } from './structured-agent-session-pending-sends'

/** A send still owns the Stop control until this chat's read reaches the point the host recorded it at.
 *  The host's reply usually lands before the read that reports the chat working; counting the send as
 *  over in between would draw Send for a moment and then Stop again. */
export function structuredAgentSessionSendAwaitsHost(
  pending: readonly Pick<StructuredAgentSessionPendingSend, 'phase' | 'recordedCursor'>[],
  cursor: AgentJournalCursor | null | undefined
): boolean {
  return pending.some(
    ({ phase, recordedCursor }) =>
      phase === 'sending' ||
      (phase === 'recorded' &&
        recordedCursor !== undefined &&
        !structuredAgentSessionReadCoversSend(cursor, recordedCursor))
  )
}
