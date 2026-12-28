import type {
  AgentJournalItemBody,
  AgentJournalMessageItem
} from '../journal/agent-session-journal-types'

/** Who asked for a turn. Only a person's turn owes that person an answer. */
export type AgentTurnInitiator = 'person' | 'agent' | 'automation'

/** What sent a message, when its own marks say no person did. They hold though the run beside them is
 *  missing or cannot be read. */
export function agentMessageNonPersonOrigin(
  body: Pick<AgentJournalMessageItem, 'automationRun' | 'memorySource' | 'origin' | 'typedBy'>
): Exclude<AgentTurnInitiator, 'person'> | undefined {
  if (body.automationRun || body.memorySource || body.origin === 'automation-run') {
    return 'automation'
  }
  return body.typedBy?.by === 'agent' ? 'agent' : undefined
}

/** A body written before these marks existed reads as a person's: one notice too many beats a missed one. */
export function agentMessageInitiator(body: AgentJournalItemBody | undefined): AgentTurnInitiator {
  if (body?.kind !== 'message' || body.role !== 'user') {
    return 'person'
  }
  const origin = agentMessageNonPersonOrigin(body)
  if (origin) {
    return origin
  }
  // A person can hand work over through agent mail; their name travels with the sender.
  return body.from && !body.from.senders.some((sender) => sender.person) ? 'agent' : 'person'
}
