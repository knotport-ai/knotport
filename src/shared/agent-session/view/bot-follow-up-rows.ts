import { isRootAgentJournalItem } from '../journal/agent-session-journal-producer'
import { agentJournalSubmissionKey } from '../journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../journal/agent-session-journal-types'
import type { NativeChatMessage } from '../../native-chat/native-chat-types'

/** A provider can acknowledge injection before finishing a tool. Wait for evidence of
 * the next step on this turn. Updates to earlier rows keep their original sequence. */
export function botFollowUpRows(
  items: readonly AgentJournalRenderItem[],
  submissions: readonly AgentJournalSubmission[]
) {
  const byItem = new Map<string, NonNullable<NativeChatMessage['botFollowUp']>>()
  const targets = submissions.filter(
    (send) =>
      send.ownerBotId &&
      send.queuedMessageId &&
      send.steerIntoTurnItemId &&
      send.dispatchState !== 'rejected'
  )
  if (targets.length) {
    const running = new Set<string>()
    const userRows = new Map<string, number>()
    const progress = new Map<string, number>()
    for (const item of items) {
      const { body, turnScope } = item
      if (body.kind === 'turn' && body.state === 'running') {
        running.add(item.itemId)
      } else if (body.kind === 'message' && body.role === 'user') {
        userRows.set(item.itemId, item.sequence)
      } else if (
        turnScope?.kind === 'turn' &&
        isRootAgentJournalItem(item) &&
        ((body.kind === 'message' && body.role === 'assistant') || body.kind === 'tool-call')
      ) {
        const id = turnScope.turnItemId
        progress.set(id, Math.max(progress.get(id) ?? -1, item.sequence))
      }
    }
    for (const send of targets) {
      // An acknowledgement alone cannot replace a still-visible optimistic bubble.
      const itemId = agentJournalSubmissionKey(send.clientMessageId)
      const sequence = userRows.get(itemId)
      if (sequence === undefined) {
        continue
      }
      const operationId = send.queuedMessageId!
      const target = send.steerIntoTurnItemId!
      const joined =
        send.answeredInTurn?.via === 'steer' && send.answeredInTurn.turnItemId === target
      // The host also publishes unknown/recovered when it releases a live send slot.
      // Its receipt is still outstanding until the provider echoes that correction.
      const inFlight =
        send.dispatchState === 'pending' ||
        (send.dispatchState === 'unknown' && (!send.recovered || send.awaitingSteerReceipt))
      const waiting =
        running.has(target) &&
        (inFlight || joined) &&
        (progress.get(target) ?? -1) <= (send.submittedSequence ?? sequence)
      byItem.set(itemId, { operationId, waiting })
    }
  }
  return byItem
}
