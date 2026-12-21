import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSubmission } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionQueuedMessage } from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { StructuredAgentSessionOptimisticMessage } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { handedOffQueuedMessageIds } from '../../../../../shared/agent-session/view/structured-agent-session-draft-hand-off'
import {
  queuedMessageCardImages,
  queuedMessageCardText,
  queuedMessageSteersIn,
  type QueuedMessageCard
} from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import type { StructuredAgentSessionPendingSend } from '../session/structured/delivery/structured-agent-session-pending-sends'

export function sendingQueuedMessageCards(
  entries: readonly StructuredAgentSessionPendingSend[]
): QueuedMessageCard[] {
  return entries.map((entry, index) => ({
    messageId: entry.clientMessageId,
    // After every card the host holds, in send order.
    position: Number.MAX_SAFE_INTEGER - entries.length + index,
    text: queuedMessageCardText(entry.body),
    ...queuedMessageCardImages(entry.body),
    state: 'waiting',
    hold: 'sending'
  }))
}

/** Host-owned cards and active queue requests stay out of transcript echoes; recorded sends remain until their row arrives. */
export function pendingSendsOutsideQueuedCards<
  Send extends {
    clientMessageId: string
    delivery?: 'queue-if-active'
    phase?: string
    queuedAtSubmit?: boolean
  }
>(pending: readonly Send[], heldIds: readonly string[], isWorking: boolean): readonly Send[] {
  const held = new Set(heldIds)
  const next = pending.filter(
    (entry) =>
      !held.has(entry.clientMessageId) &&
      !(
        (entry.queuedAtSubmit ?? isWorking) &&
        entry.delivery === 'queue-if-active' &&
        entry.phase !== 'unconfirmed'
      )
  )
  return next.length === pending.length ? pending : next
}

export function pendingQueueSendsOnTheirWay(
  pending: readonly StructuredAgentSessionPendingSend[],
  heldIds: readonly string[],
  isWorking: boolean,
  submissions: readonly AgentJournalSubmission[]
): StructuredAgentSessionPendingSend[] {
  const recorded = new Set([
    ...heldIds,
    ...handedOffQueuedMessageIds(submissions),
    ...submissions.map((submission) => submission.clientMessageId)
  ])
  return pending.filter(
    (entry) =>
      entry.phase === 'sending' &&
      (entry.queuedAtSubmit ?? isWorking) &&
      entry.delivery === 'queue-if-active' &&
      !recorded.has(entry.clientMessageId)
  )
}

/** Steers the running turn has yet to take in read as sent messages, as when the host steers at once. */
export function steeringQueuedMessageEchoes(
  queuedMessages: readonly AgentSessionQueuedMessage[] | null | undefined,
  submissions: readonly AgentJournalSubmission[],
  pending: readonly Pick<StructuredAgentSessionPendingSend, 'clientMessageId' | 'queuedAt'>[],
  session: { agentWorking: boolean; queuePaused: boolean },
  journalItems?: readonly { itemId: string }[]
): StructuredAgentSessionOptimisticMessage[] {
  const steering = (queuedMessages ?? []).filter((message) =>
    queuedMessageSteersIn(message, session)
  )
  if (steering.length === 0) {
    return []
  }
  const active = submissions.filter((submission) => submission.dispatchState !== 'rejected')
  // When journal rows are supplied, retain the steering echo until the claimed journal row lands
  // so handing off from queue card to journal item neither flickers nor duplicates.
  const journalled = journalItems ? new Set(journalItems.map((item) => item.itemId)) : null
  const handedOff = journalled
    ? handedOffQueuedMessageIds(
        active.filter((submission) =>
          journalled.has(agentJournalSubmissionKey(submission.clientMessageId))
        )
      )
    : handedOffQueuedMessageIds(active)
  const sentAt = new Map(pending.map((entry) => [entry.clientMessageId, entry.queuedAt]))
  return steering
    .filter((message) => !handedOff.has(message.messageId))
    .sort((left, right) => left.position - right.position)
    .map((message) => ({
      clientMessageId: message.messageId,
      body: message.body,
      queuedAt: sentAt.get(message.messageId) ?? null,
      phase: 'recorded',
      ...(message.botSteer ? { botSteer: true as const } : {}),
      steers: true
    }))
}
