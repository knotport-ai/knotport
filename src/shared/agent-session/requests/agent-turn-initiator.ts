import type { AgentJournalItemBody } from '../journal/agent-session-journal-types'

/** Who asked for a turn. Only a person's turn owes that person an answer. */
export type AgentTurnInitiator = 'person' | 'agent' | 'automation'

/** A body written before these marks existed reads as a person's: one notice too many beats a missed one. */
export function agentMessageInitiator(body: AgentJournalItemBody | undefined): AgentTurnInitiator {
  if (body?.kind !== 'message' || body.role !== 'user') {
    return 'person'
  }
  if (body.automationRun || body.memorySource || body.origin === 'automation-run') {
    return 'automation'
  }
  if (body.typedBy?.by === 'agent') {
    return 'agent'
  }
  // A person can hand work over through agent mail; their name travels with the sender.
  return body.from && !body.from.senders.some((sender) => sender.person) ? 'agent' : 'person'
}
