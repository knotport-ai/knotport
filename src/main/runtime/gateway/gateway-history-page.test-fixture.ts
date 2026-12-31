// A chat's history page by page, as its host's history route answers with it.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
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
