// What is already open on the same thing, whichever bot has it: asked before a yes starts anything, and
// told to a bot that adds its own.
import { peopleScope } from './bot-item-people-scope'
import type { BotItemAddInput, BotItemBeside, BotItemLinkInput } from './bot-items-input'
import { BotItemsReads, type BotItemListQuery } from './bot-items-reads'
import {
  itemTargets,
  kinshipOfItem,
  workOfTitle,
  type OpenItem,
  type WorkAbout
} from './goals/goal-open-item'
import type { Kinship } from './goals/goal-same-work'

export class BotItemOpenWork extends BotItemsReads {
  /** Every open item of every bot that is for these people, as `list` scopes one bot's: with the pull
   *  requests and addresses it links. */
  openLinks({ actsForAccounts }: Pick<BotItemListQuery, 'actsForAccounts'>): {
    uid: string
    number: number
    botId: string
    title: string
    links: { kind: string; ref: string }[]
  }[] {
    const people = peopleScope({ actsForAccounts })
    return this.db
      .prepare(
        `SELECT items.uid, items.number, items.owner_bot_id, items.title,
           (SELECT json_group_array(json_object('kind', l.kind, 'ref', l.ref)) FROM item_links l
             WHERE l.item_uid = items.uid AND l.kind IN ('pr', 'url')) AS links
           FROM items WHERE items.status NOT IN ('done', 'canceled')${people.sql}
          ORDER BY items.number`
      )
      .all(...people.args)
      .map((row) => ({
        uid: String(row.uid),
        number: Number(row.number),
        botId: String(row.owner_bot_id),
        title: String(row.title),
        links: JSON.parse(String(row.links))
      }))
  }

  /** An open item of the owner's, of any bot, that stands to this in one of these ways, but for some. */
  protected ownerItemOn(
    except: readonly string[],
    about: WorkAbout,
    kin: readonly Kinship[]
  ): OpenItem | null {
    return (
      this.openLinks({ actsForAccounts: null })
        .map(({ links, ...item }) => ({ ...item, targets: itemTargets(links) }))
        .find((item) => !except.includes(item.uid) && kin.includes(kinshipOfItem(item, about))) ??
      null
    )
  }

  /** Another open item on what a new one links. Told, never refused: its owner may well want both. */
  protected besideAdded(
    uid: string,
    { title, ownerBotId }: BotItemAddInput,
    links: readonly BotItemLinkInput[],
    now: number
  ): BotItemBeside | null {
    const pages = itemTargets(links)
    const other =
      pages.length > 0
        ? this.ownerItemOn([uid], { ...workOfTitle(title), target: null, pages, seenAt: now }, [
            'same',
            'unsure'
          ])
        : null
    // Another bot's item is not this one's to read.
    return other && (other.botId === ownerBotId ? { number: other.number } : { ofAnotherBot: true })
  }
}
