// The pull requests a delivery names, linked in the delivery's own transaction: a delivery refused for any
// reason links none, and one that goes through links them before its status is weighed. Also the
// repositories a bot's items link, which say whose repository a summary's `repo #n` is.
import { parseGitHubPrRefOrLink } from '../../shared/bots/bot-item-reference'
import { linkWords, mailsItemChat, type BotItemBotActor } from './bot-items-input'
import type { BotItemRecord } from './bot-items-schema'
import { BotItemSupersedes } from './bot-item-supersedes'

const PR_REPOS_SQL = `SELECT l.ref FROM item_links l JOIN items i ON i.uid = l.item_uid
  WHERE l.kind = 'pr' AND i.owner_bot_id = ? ORDER BY l.added_event DESC LIMIT 500`

/** How many repositories a bot's links offer as context. */
const PR_REPOS_MAX = 50

export class BotItemDeliveryLinks extends BotItemSupersedes {
  /** The `owner/repo` of every pull request the bot's items link, newest first. */
  prRepos(botId: string): string[] {
    const repos = new Set<string>()
    for (const row of this.db.prepare(PR_REPOS_SQL).all(botId)) {
      const ref = parseGitHubPrRefOrLink(String(row.ref))
      if (ref) {
        repos.add(ref.slice(0, ref.indexOf('#')).toLowerCase())
      }
      if (repos.size >= PR_REPOS_MAX) {
        break
      }
    }
    return [...repos]
  }

  /** Links the pull requests `prs` names that the item doesn't link yet, inside its caller's transaction. */
  protected linkDeliveredPrs(
    item: BotItemRecord,
    prs: readonly string[] | undefined,
    actor: BotItemBotActor,
    now: number
  ): void {
    const held = new Set(
      this.links(item.uid).flatMap((link) => (link.kind === 'pr' ? [link.ref.toLowerCase()] : []))
    )
    const fresh = new Map<string, { kind: 'pr'; ref: string }>()
    for (const raw of prs ?? []) {
      const ref = parseGitHubPrRefOrLink(raw)
      if (ref && !held.has(ref.toLowerCase())) {
        fresh.set(ref.toLowerCase(), { kind: 'pr', ref })
      }
    }
    if (fresh.size === 0) {
      return
    }
    const links = [...fresh.values()]
    const data = { links: links.map(linkWords) }
    const eventId = this.appendEvent(
      item.uid,
      'linked',
      actor,
      data,
      mailsItemChat(item, actor),
      now
    )
    this.insertLinks(item.uid, links, eventId)
  }
}
