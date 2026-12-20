import { agentJournalSubmissionProvenUnwritten } from '../../../../shared/agent-session/requests/agent-session-queued-submission'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { classifyDispatchRejection } from '../../../../shared/agent-session/requests/structured-agent-session-dispatch-rejection'
// Reducer and queue settlement must agree: ignored dispatch rows cannot change card state.

/** Accepted/rejected states are terminal; late rows must never reopen them. */
export function journalDispatchRowApplies(
  submission: Pick<AgentJournalSubmission, 'dispatchState'> | undefined
): boolean {
  return (
    submission !== undefined &&
    submission.dispatchState !== 'rejected' &&
    submission.dispatchState !== 'accepted'
  )
}

/** Requeue only proven-undelivered cards; ambiguous handoffs stay spent. */
export type QueuedHandOffOutcome = 'returned' | 'waiting' | 'inDoubt'

export function queuedHandOffOutcome(
  rejected: Pick<
    AgentJournalSubmission,
    'reason' | 'rejection' | 'handoverRecorded' | 'handedOverAt' | 'answeredInTurn'
  >
): QueuedHandOffOutcome {
  const failure = classifyDispatchRejection(rejected)
  // A mandatory reconnect cannot be repaired by replaying the same automatic claim.
  if (failure.kind === 'brokerReconnect') {
    return !rejected.answeredInTurn && agentJournalSubmissionProvenUnwritten(rejected)
      ? 'returned'
      : 'inDoubt'
  }
  if (failure.verdict !== null) {
    return 'returned'
  }
  return agentJournalSubmissionProvenUnwritten(rejected) ? 'waiting' : 'inDoubt'
}

export function queuedHandOffInDoubt(submission: AgentJournalSubmission): boolean {
  return submission.dispatchState === 'rejected'
    ? queuedHandOffOutcome(submission) === 'inDoubt'
    : journalDispatchRowApplies(submission) && !agentJournalSubmissionProvenUnwritten(submission)
}
