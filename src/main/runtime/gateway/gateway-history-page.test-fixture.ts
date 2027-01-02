// A chat's history page by page, as its host's history route answers with it.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { JournalTurnEntries } from '../../native-chat/agent-session-journal/journal-domain-turn-entries'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { HOME } from './gateway-presentation.test-fixture'

export const cursor = (sequence: number) => ({ epoch: 'epoch-1', sequence })

/** As a phone that asks for the presentation is given one. */
export const above = (sequence: number, revision = 0) => ({ ...cursor(sequence), revision })

/** The newest entries of a chat. */
export function pageOf(all: AgentJournalRenderItem[], limit = 40) {
  const items = structuredClone(all.slice(-limit))
  const [oldest, newest] = [items[0], items.at(-1)].map((item) =>
    item ? cursor(item.sequence) : null
  )
  return {
    sessionId: HOME,
    items,
    submissions: [],
    window: { oldest, newest, nextCursor: oldest ?? cursor(0) },
    hasOlder: all.length > limit,
    hasNewer: false,
    latestTurn: null
  }
}

/** The entries of these turns as their journal reads them: each turn's own, and what opened it. */
export function turnEntriesOf(
  all: readonly AgentJournalRenderItem[],
  turnItemIds: readonly string[]
): JournalTurnEntries {
  const isTurn = (id: string | undefined) => id !== undefined && turnItemIds.includes(id)
  const openers = all.flatMap(({ itemId, body }) =>
    body.kind === 'turn' && isTurn(itemId) ? [body.userItemId] : []
  )
  const items = all.filter(
    ({ itemId, turnScope }) =>
      isTurn(itemId) ||
      openers.includes(itemId) ||
      isTurn(turnScope?.kind === 'turn' ? turnScope.turnItemId : undefined)
  )
  return { items: structuredClone(items), submissions: [], unread: [] }
}

/** What is read straight from the journal of this chat. */
export const journalOf = (
  all: readonly AgentJournalRenderItem[],
  historyRevision: JournalSqlReads['historyRevision']
) => ({
  historyRevision,
  turnEntries: async (turnItemIds: readonly string[]) => turnEntriesOf(all, turnItemIds)
})
