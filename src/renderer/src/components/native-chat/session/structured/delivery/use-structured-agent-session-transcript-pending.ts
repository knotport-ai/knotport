import { useMemo } from 'react'
import type { AgentJournalSubmission } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionQueuedMessage } from '../../../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { StructuredAgentSessionOptimisticMessage } from '../../../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import {
  pendingSendsOutsideQueuedCards,
  steeringQueuedMessageEchoes
} from '../../../queue/structured-agent-session-sending-queued-cards'
import type { StructuredAgentSessionPendingSend } from './structured-agent-session-pending-sends'

/** The sends the transcript draws before the host records them: queued ones stay in their cards, and
 *  a shared agent's held messages follow. */
export function useStructuredAgentSessionTranscriptPending(
  chat: {
    journalItems?: readonly { itemId: string }[]
    queuedMessages: readonly AgentSessionQueuedMessage[] | null
    queuePause: unknown
    submissions: readonly AgentJournalSubmission[]
  },
  pending: readonly StructuredAgentSessionPendingSend[],
  isWorking: boolean,
  held: readonly StructuredAgentSessionOptimisticMessage[]
): readonly StructuredAgentSessionOptimisticMessage[] {
  const { journalItems, queuedMessages, submissions } = chat
  const queuePaused = chat.queuePause !== null
  return useMemo(() => {
    const queuedIds = (queuedMessages ?? []).map((message) => message.messageId)
    const outside = pendingSendsOutsideQueuedCards(pending, queuedIds, isWorking)
    const steering = steeringQueuedMessageEchoes(
      queuedMessages,
      submissions,
      pending,
      {
        agentWorking: isWorking,
        queuePaused
      },
      journalItems
    )
    // The host's queue is older than this client's next, as yet unrecorded send.
    return steering.length > 0 || held.length > 0 ? [...steering, ...outside, ...held] : outside
  }, [held, isWorking, journalItems, pending, queuePaused, queuedMessages, submissions])
}
