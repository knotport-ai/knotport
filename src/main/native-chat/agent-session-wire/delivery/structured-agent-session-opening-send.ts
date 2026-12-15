import type { StructuredAgentSessionDeliveryLoopDeps } from './structured-agent-session-delivery-loop-deps'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionProviderChild } from '../host/structured-agent-session-host-types'
import type { JournalWorkReader } from '../../agent-session-journal/journal-work-read'
import type { SqlAgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type { StructuredAgentSessionObservedWork } from '../observations/structured-agent-session-observed-work'
import { selectableStructuredSubmission } from './structured-agent-session-input-selection'

/** Opening obligations and raw root-turn evidence share the worker's read snapshot. */
export async function structuredAgentSessionSendOpeningTurnInJournal(
  readWork: JournalWorkReader,
  fence: number
): Promise<boolean> {
  return (await readWork({ kind: 'opening-send', fence })).opening
}

/** Oldest pending send, unless an earlier send still opens its turn; settlement wakes delivery. */
export async function structuredAgentSessionNextHandover(
  session: { journal: SqlAgentSessionJournal },
  fence: number,
  readWork: JournalWorkReader,
  _sessionId: string,
  work?: StructuredAgentSessionObservedWork | null
) {
  if (await structuredAgentSessionSendOpeningTurnInJournal(readWork, fence)) {
    return undefined
  }
  return selectableStructuredSubmission(session.journal, work ?? null)
}

export function preparedStructuredSessionHandover(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'readiness' | 'deliveryOrder'>,
  sessionId: string,
  child: StructuredAgentSessionProviderChild,
  submission: AgentJournalSubmission
) {
  return {
    ok: true as const,
    awaited: { generation: child.generation, fence: child.fence },
    clientMessageId: submission.clientMessageId,
    readiness: child.phase === 'starting' ? deps.readiness(sessionId, child) : null,
    before: deps.deliveryOrder.beforeSend(sessionId, submission.clientMessageId)
  }
}
