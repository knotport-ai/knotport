import type { AgentSessionSubscribeEvent } from '../../agent-session-wire'
import type {
  AgentJournalSubmission,
  AgentJournalMessageItem
} from '../../journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../journal/agent-session-journal-item-key'
import { agentSessionFailureFact } from '../../failures/agent-session-failure'

export const queuedBody: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Compare the last two builds.' }]
}
export const waitingCard = {
  messageId: 'next',
  position: 0,
  state: 'waiting' as const,
  body: queuedBody
}
type Batch = Extract<AgentSessionSubscribeEvent, { type: 'batch' }>

// The host consumes one card into a new thread-scoped submission, then moves its
// user row to the rejection sequence and publishes the same waiting card again.
export function reconnectAttempt(
  sessionId: string,
  epoch: string,
  turnItemId: string,
  sequence: number,
  submittedAt: number,
  rejected: boolean
): Batch {
  const clientMessageId = `attempt-${sequence}`
  const submission: AgentJournalSubmission = {
    clientMessageId,
    queuedMessageId: waitingCard.messageId,
    ownerBotId: 'bot-cos',
    steerIntoTurnItemId: turnItemId,
    submittedSequence: sequence,
    submittedAt,
    fence: 1,
    providerItemId: null,
    payloadFingerprint: 'same-draft',
    handoverRecorded: true,
    dispatchState: rejected ? 'rejected' : 'pending',
    resolvedAt: rejected ? submittedAt + 50 : null,
    reason: rejected ? 'Reconnect before delivery' : null,
    ...(rejected
      ? {
          rejection: agentSessionFailureFact('brokerReconnect', { neverReachedAgent: true }),
          answeredInTurn: null
        }
      : {})
  }
  const cursor = { epoch, sequence: sequence + Number(rejected) }
  return {
    type: 'batch',
    sessionId,
    working: true,
    queuedMessages: rejected ? [waitingCard] : [],
    queuePause: null,
    batch: {
      cursor,
      removedItemIds: [],
      submissions: [submission],
      items: [
        {
          itemId: agentJournalSubmissionKey(clientMessageId),
          sequence: cursor.sequence,
          revision: 0,
          observedAt: submission.resolvedAt ?? submittedAt,
          body: queuedBody,
          turnScope: { kind: 'thread' }
        }
      ]
    }
  }
}
