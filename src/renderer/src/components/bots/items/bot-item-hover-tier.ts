// Which hover a Bot item row opens: its title alone, or a short progress peek when it links work.
// Decided from the list's own fields only, so a hover never grows from one into the other when the
// item's full read lands.
import { botItemGitHubRefOfUrl } from '../../../../../shared/bots/bot-item-link-names'
import {
  botItemLinkRows,
  type BotItemGitHubRow,
  type BotItemLinkRow
} from '../../../../../shared/bots/bot-item-link-rows'
import type { BotItem, BotItemEvent, BotItemLinkView } from '../../../../../shared/bots/bot-items'

/** Rich: it links a worker, a PR, or a GitHub issue or PR by URL. A worker's report rides on its link. */
export function isRichBotItemPreview(item: Pick<BotItem, 'links'>): boolean {
  return item.links.some(
    (link) =>
      link.kind === 'dispatch' ||
      link.kind === 'pr' ||
      (link.kind === 'url' && botItemGitHubRefOfUrl(link.ref) !== null)
  )
}

export type BotItemPeekPill = BotItemGitHubRow | Extract<BotItemLinkRow, { kind: 'worker' }>

/** At most this many pills; the rest are counted after them. */
export const BOT_ITEM_PEEK_PILLS = 4

function pillRank(row: BotItemPeekPill): number {
  return row.kind === 'worker' ? 2 : row.type === 'issue' ? 0 : 1
}

/** The peek's pills: its issues, then PRs, then workers, one per worker chain and per PR. */
export function botItemPeekPills(links: readonly BotItemLinkView[]): {
  pills: BotItemPeekPill[]
  more: number
} {
  const rows = botItemLinkRows(links)
    .filter((row): row is BotItemPeekPill => row.kind === 'worker' || row.kind === 'github')
    .toSorted((a, b) => pillRank(a) - pillRank(b))
  return {
    pills: rows.slice(0, BOT_ITEM_PEEK_PILLS),
    more: Math.max(0, rows.length - BOT_ITEM_PEEK_PILLS)
  }
}

/** The newest comment the bot left on it: where the work stands, in its own words. Only the item's
 *  live read has its events. */
export function botItemPeekLatestComment(events: readonly BotItemEvent[]): string | null {
  let latest: BotItemEvent | null = null
  for (const event of events) {
    if (
      event.kind === 'commented' &&
      event.actor.kind === 'bot' &&
      typeof event.data.text === 'string' &&
      event.data.text.trim() &&
      (!latest || event.at >= latest.at)
    ) {
      latest = event
    }
  }
  return latest ? String(latest.data.text).trim() : null
}

/** The newest worker report's subject, which the list already carries. */
export function botItemPeekReport(links: readonly BotItemLinkView[]): string | null {
  for (let index = links.length - 1; index >= 0; index--) {
    const link = links[index]
    if (link?.kind === 'dispatch' && link.report?.subject.trim()) {
      return link.report.subject.trim()
    }
  }
  return null
}
