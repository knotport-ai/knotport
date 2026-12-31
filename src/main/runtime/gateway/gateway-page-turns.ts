// The turns of a page that the page doesn't hold whole.
import type { AgentSessionLatestTurn } from '../../../shared/agent-session/agent-session-wire'
import type { GatewayJournalItem } from './gateway-visible-thread'

export function turnItemId(item: Pick<GatewayJournalItem, 'turnScope'>): string | undefined {
  const scope = item.turnScope
  return scope &&
    typeof scope === 'object' &&
    'turnItemId' in scope &&
    typeof scope.turnItemId === 'string'
    ? scope.turnItemId
    : undefined
}

const isOnPage = (items: readonly GatewayJournalItem[], id: string): boolean =>
  items.some(({ itemId }) => itemId === id)

/** `items` with the record of the chat's latest turn before the first of its entries, once it settled
 *  and when it began above the page. */
export function withLatestTurn(
  items: readonly GatewayJournalItem[],
  latest: AgentSessionLatestTurn | null | undefined
): readonly GatewayJournalItem[] {
  if (!latest || latest.turn.state === 'running' || isOnPage(items, latest.itemId)) {
    return items
  }
  const index = items.findIndex((item) => turnItemId(item) === latest.itemId)
  if (index === -1) {
    return items
  }
  const { itemId, observedAt, turn } = latest
  return [
    ...items.slice(0, index),
    { itemId, observedAt, body: { kind: 'turn', ...turn } },
    ...items.slice(index)
  ]
}

/** The turn whose record two pages may both hold, each with only some of its replies. A phone keeps the
 *  newer page's, so neither may tell a reply in it: the latest turn where it began above, or the last
 *  one of a page that has newer entries. */
export function gatewaySplitTurn(
  items: readonly GatewayJournalItem[],
  latest: AgentSessionLatestTurn | null | undefined,
  hasNewer: boolean
): string | undefined {
  return latest && !isOnPage(items, latest.itemId)
    ? latest.itemId
    : hasNewer
      ? items.findLast(({ body }) => body?.kind === 'turn')?.itemId
      : undefined
}
