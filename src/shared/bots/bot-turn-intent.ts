import { agentJournalSubmissionKey } from '../agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalSubmission,
  AgentJournalRenderItem,
  AgentJournalMessageItem
} from '../agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../agent-session/lifecycle/records/agent-session-turn-record'

/** A client can narrow the host's choice to one observed turn. No observation means queue. */
export function botTurnIntent(
  items: readonly AgentJournalRenderItem[],
  epoch: string | undefined,
  turnId: string | null | undefined,
  submissions: readonly AgentJournalSubmission[] = []
): { botTurnEpoch?: string; steerIntoTurnItemId?: string } {
  if (!epoch) {
    return {}
  }
  const current = items.findLast((item) => {
    const turn = readAgentJournalTurn(item.body)
    return turn?.state === 'running' && turn.turnId === turnId
  })
  if (current) {
    return { botTurnEpoch: epoch, steerIntoTurnItemId: current.itemId }
  }
  if (turnId) {
    return {}
  }
  // The durable owner send exists before the provider allocates its turn id.
  const opening = submissions.findLast(
    (send) =>
      send.ownerBotId &&
      !send.answeredInTurn &&
      !send.steerIntoTurnItemId &&
      send.handoverRecorded &&
      send.dispatchState !== 'rejected'
  )
  const last = items.findLast(
    (item) => item.body.kind === 'turn' && (!item.turnScope || item.turnScope.kind === 'thread')
  )
  if (opening && (opening.submittedSequence ?? 0) > (last?.sequence ?? 0)) {
    return {
      botTurnEpoch: epoch,
      steerIntoTurnItemId: agentJournalSubmissionKey(opening.clientMessageId)
    }
  }
  // Only an explicit host failover reservation can use this failed turn as a target.
  return last?.body.kind === 'turn' && last.body.outcome === 'failure'
    ? { botTurnEpoch: epoch, steerIntoTurnItemId: last.itemId }
    : {}
}

/** Recheck after an edit, including a raw slash command an older client did not classify. */
export function botTurnCommand(body: AgentJournalMessageItem): boolean {
  const text = body.blocks.find((block) => block.type === 'text')
  return !!body.command || text?.text.trimStart().startsWith('/') === true
}
