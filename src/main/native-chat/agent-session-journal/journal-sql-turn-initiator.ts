import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  agentMessageInitiator,
  type AgentTurnInitiator
} from '../../../shared/agent-session/requests/agent-turn-initiator'
import { journalDomainSteeredItemIds } from './journal-domain-status-inputs'
import { journalCanonicalItemId } from './journal-sql-item-reads'
import type { JournalSqlScope } from './journal-sql-scope'

/** Reads the opener first; the turn's other messages matter only when no person opened it. */
export function turnInitiator(
  state: {
    scope: JournalSqlScope
    displayed: (itemId: string) => AgentJournalRenderItem | null | undefined
  },
  item: AgentJournalRenderItem
): AgentTurnInitiator {
  // A turn can name a message by its provider's alias of the row.
  const canonical = journalCanonicalItemId(state.scope.db, state.scope.prefix)
  const initiatorOf = (id: string) => agentMessageInitiator(state.displayed(canonical(id))?.body)
  const opener = readAgentJournalTurn(item.body)?.userItemId
  const initiator = opener === item.itemId ? 'agent' : opener ? initiatorOf(opener) : 'person'
  if (initiator === 'person') {
    return initiator
  }
  for (const id of journalDomainSteeredItemIds(state.scope, item.itemId)) {
    if (initiatorOf(id) === 'person') {
      return 'person'
    }
  }
  return initiator
}
