// An item's Knotport Network links as their own rows: an order waiting on the owner draws its
// approval card, a negotiation a quiet row. Kept apart from `botItemLinkRows`, whose rows every
// client draws, so only a client that can show the approval card asks for these.
import type { BotItemLinkView } from './bot-items'

export type BotItemUcpLinkRow = { kind: 'ucp_order' | 'ucp_negotiation'; key: string; ref: string }

/** Orders first (they can need the owner), then negotiations; each ref once. */
export function botItemUcpLinkRows(links: readonly BotItemLinkView[]): BotItemUcpLinkRow[] {
  const seen = new Set<string>()
  const rows: BotItemUcpLinkRow[] = []
  for (const kind of ['ucp_order', 'ucp_negotiation'] as const) {
    for (const link of links) {
      const key = `${kind}:${link.ref}`
      if (link.kind === kind && link.ref && !seen.has(key)) {
        seen.add(key)
        rows.push({ kind, key, ref: link.ref })
      }
    }
  }
  return rows
}
