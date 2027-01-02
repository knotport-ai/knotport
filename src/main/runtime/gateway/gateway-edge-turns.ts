// The silent turns of a page, with those at its edges told from all of them. A chat is read a few dozen
// entries at a time, so what opened a page's first turn is often above it, and a page above the newest
// one may end in the middle of its last. Such a part can't say whether its turn left nothing to see, and
// a phone keeps a row it was once sent: every check a bot made without a word would leave one behind as
// the newest page moved past it. So the rest of the turn is read from the journal.
import type { AgentSessionHistoryPage } from '../../../shared/agent-session/agent-session-wire'
import { compareAgentJournalItems } from '../../../shared/agent-session/journal/agent-session-journal-position'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { structuredAgentTurnAnchors } from '../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { agentJournalItemForWire } from '../../native-chat/agent-session-wire/publication/history/agent-session-item-wire-form'
import { gatewayRowAsksOwner, type GatewayPageAsks } from './gateway-answered-asks'
import { gatewayPageCards, type GatewayPageCards } from './gateway-page-cards'
import { turnItemId, withLatestTurn } from './gateway-page-turns'
import { gatewaySilentTurns } from './gateway-silent-turns'

type Page = Pick<AgentSessionHistoryPage, 'items' | 'submissions' | 'latestTurn' | 'hasNewer'>
type Entries = Pick<Page, 'items' | 'submissions'>

/** Whether a turn left nothing to see, by what these entries hold of it. It is told apart from the turns
 *  around it: the steps of one that nobody's message opened can join a row of the turn before. */
function isSilent(
  turn: string,
  { items, submissions }: Entries,
  asksOwner: (rowId: string) => boolean
): boolean {
  const opener = structuredAgentTurnAnchors(items, submissions).get(turn)
  const own = items.filter(
    (item) =>
      item.itemId === turn ||
      item.itemId === opener ||
      turnItemId(item) === turn ||
      // It may be of any turn.
      (item.turnScope?.kind !== 'turn' && item.turnScope?.kind !== 'thread')
  )
  return gatewaySilentTurns(
    { items: own, submissions, latestTurn: null, wholeTurn: turn },
    asksOwner
  ).has(turn)
}

/** The turns that left nothing to see by all the page holds of them, but that it can't tell for sure:
 *  some of them may be beyond it. Any other is told by the page alone. */
export function gatewayEdgeTurns(page: Page): ReadonlySet<string> {
  const unasked = () => false
  const items = [...withLatestTurn(page.items, page.latestTurn)]
  const told = gatewaySilentTurns(page, unasked)
  const { submissions } = page
  const anchors = structuredAgentTurnAnchors(items, submissions)
  const edge = items.flatMap(({ itemId, body }) => {
    const opener = anchors.has(itemId) ? readAgentJournalTurn(body)?.userItemId : undefined
    // What opened a turn whose record doesn't name it can't be found.
    if (opener === undefined) {
      return []
    }
    const openerIsElsewhere = opener !== itemId && anchors.get(itemId) === itemId
    const isSure = told.has(itemId) && !openerIsElsewhere
    return !isSure && isSilent(itemId, { items, submissions }, unasked) ? [itemId] : []
  })
  return new Set(edge)
}

/** The entries of these turns, with the page's own as the page has them, and the turns that could not be
 *  read whole: the journal gives only so much at once. */
async function readWholeTurns(
  conversationId: string,
  page: Page,
  turns: ReadonlySet<string>
): Promise<Entries & { unread: ReadonlySet<string> }> {
  const nothing = { items: page.items, submissions: page.submissions, unread: turns }
  const first = page.items[0]
  const last = page.items.at(-1)
  if (!first || !last) {
    return nothing
  }
  try {
    const reads = await getStructuredAgentSessionHost()?.journalReads(conversationId)
    if (!reads) {
      return nothing
    }
    const { items, submissions, unread } = await reads.turnEntries([...turns])
    const beyond = items.map((item) => agentJournalItemForWire(item).item)
    return {
      items: [
        ...beyond.filter((item) => compareAgentJournalItems(item, first) < 0),
        ...page.items,
        // What came after the newest page was read is not of it.
        ...beyond.filter((item) => page.hasNewer && compareAgentJournalItems(item, last) > 0)
      ],
      // Every send of these turns. The page's others are of none of them.
      submissions,
      unread: new Set(unread)
    }
  } catch {
    console.warn("[gateway] The rest of a chat's turn could not be read for a phone.")
    return nothing
  }
}

export type GatewayPageTurns = {
  /** The cards of all that was read, whose asks tell whether a turn still waits on the owner. */
  cards: GatewayPageCards
  /** The records of the page's silent turns, by what became of those asks. */
  silentTurns: (asks: (of: GatewayPageCards) => GatewayPageAsks) => ReadonlySet<string>
}

/** Reads beyond the page only where a turn needs it, and never the chat around that turn. One that can't
 *  be read whole keeps its work: what it left may be in the part that is missing. */
export async function readGatewayPageTurns(
  conversationId: string,
  page: Page,
  cards: GatewayPageCards
): Promise<GatewayPageTurns> {
  const turns = gatewayEdgeTurns(page)
  const onPage = (asks: GatewayPageAsks): string[] =>
    [...gatewaySilentTurns(page, (row) => gatewayRowAsksOwner(asks, row))].filter(
      (turn) => !turns.has(turn)
    )
  if (turns.size === 0) {
    return { cards, silentTurns: (asks) => new Set(onPage(asks(cards))) }
  }
  const whole = await readWholeTurns(conversationId, page, turns)
  const wholeCards = gatewayPageCards(whole.items)
  const told = [...turns].filter((turn) => !whole.unread.has(turn))
  return {
    cards: wholeCards,
    silentTurns: (asks) => {
      const now = asks(wholeCards)
      return new Set([
        ...onPage(asks(cards)),
        ...told.filter((turn) => isSilent(turn, whole, (row) => gatewayRowAsksOwner(now, row)))
      ])
    }
  }
}
