import { ordinaryOwnerChildNeedsReplacement } from '../../../security/ordinary-owner-execution'
import {
  botOwnerGithubChild,
  discardBotOwnerGithubSend
} from '../../../security/github-bot-owner-turn'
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
  sessionId: string,
  work?: StructuredAgentSessionObservedWork | null
) {
  if (await structuredAgentSessionSendOpeningTurnInJournal(readWork, fence)) {
    return undefined
  }
  const next = await selectableStructuredSubmission(session.journal, work ?? null)
  const scoped = botOwnerGithubChild(sessionId, fence)
  if (!next || (scoped && scoped.messageId !== next.clientMessageId)) {
    return undefined
  }
  // An input selected for an existing child never authorizes a subsequent acquisition.
  discardBotOwnerGithubSend(sessionId, next.clientMessageId)
  return next
}

export function preparedStructuredSessionHandover(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'readiness' | 'deliveryOrder'>,
  sessionId: string,
  child: StructuredAgentSessionProviderChild,
  submission: AgentJournalSubmission
) {
  const isolated = botOwnerGithubChild(sessionId, child.fence)
  if (
    ordinaryOwnerChildNeedsReplacement(sessionId, child.fence, submission.clientMessageId) ||
    (isolated && submission.clientMessageId !== isolated.messageId)
  ) {
    return null
  }
  return {
    ok: true as const,
    awaited: { generation: child.generation, fence: child.fence },
    clientMessageId: submission.clientMessageId,
    readiness: child.phase === 'starting' ? deps.readiness(sessionId, child) : null,
    before: deps.deliveryOrder.beforeSend(sessionId, submission.clientMessageId)
  }
}
