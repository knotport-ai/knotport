// `--supersedes` on an add or a delivery: the items it replaces close as canceled in the same transaction,
// each side naming the other. The bot says which; the host only checks they are its own and open, and points
// out open items of the same chat an add might belong with.
import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import type { BotItemRef } from '../../shared/bots/bot-item-supersedes'
import { BotItemError } from './bot-item-error'
import type { BotItemBotActor } from './bot-items-input'
import { BotItemOpenWork } from './bot-item-open-work'
import type { BotItemRecord } from './bot-items-schema'

/** An item a write closed as replaced, and the event that closed it. */
export type SupersededBotItem = BotItemRef & { eventId: number }

/** An open item of the same chat that waits on the owner or already has a delivery. */
export type BotItemSibling = Pick<BotItemRecord, 'number' | 'title'>

export const itemRef = ({ uid, number }: BotItemRecord): BotItemRef => ({ uid, number })

/** Each must be the writing bot's own open item: checked before anything is written, or any mail sent. */
export function assertBotItemsSupersedable(
  items: readonly BotItemRecord[],
  actor: BotItemBotActor,
  replacement?: Pick<BotItemRecord, 'uid'>
): void {
  for (const item of items) {
    if (item.ownerBotId !== actor.botId) {
      throw new BotItemError(
        'not_owner',
        `Item ${item.number} belongs to another bot, so it can't be superseded from here. Nothing was written.`
      )
    }
    if (item.uid === replacement?.uid) {
      throw new BotItemError(
        'invalid_argument',
        `Item ${item.number} can't supersede itself: another \`deliver\` on it is already its next revision.`
      )
    }
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError(
        'item_closed',
        `Item ${item.number} is already closed, so there is nothing to supersede. Nothing was written.`
      )
    }
  }
}

export class BotItemSupersedes extends BotItemOpenWork {
  /** The items `uids` name, once each, ready to be replaced by `replacement`. */
  protected supersedable(
    uids: readonly string[] | undefined,
    actor: BotItemBotActor,
    replacement?: Pick<BotItemRecord, 'uid'>
  ): BotItemRecord[] {
    const items = [...new Set(uids)].map((uid) => this.requireItem(uid))
    assertBotItemsSupersedable(items, actor, replacement)
    return items
  }

  /** Closes them as replaced. No mail: the bot that would read it is the one that said so. */
  protected supersede(
    items: readonly BotItemRecord[],
    by: BotItemRef,
    actor: BotItemBotActor,
    now: number
  ): SupersededBotItem[] {
    return items.map(({ uid, number, status }) => {
      this.writeStatus(uid, 'canceled', null, actor, now)
      const moved = { from: status, to: 'canceled', cause: 'superseded', by }
      return { uid, number, eventId: this.appendEvent(uid, 'status', actor, moved, false, now) }
    })
  }

  /** This chat's other open items the new one might belong with, newest change first. */
  protected siblingsOf(item: BotItemRecord): BotItemSibling[] {
    return this.db
      .prepare(
        `SELECT i.number, i.title FROM items i
         WHERE i.owner_bot_id = ? AND i.chat_id = ? AND i.uid <> ?
           AND i.status NOT IN ('done', 'canceled')
           AND (i.status = 'needs_you' OR EXISTS (
             SELECT 1 FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'commented'
               AND json_valid(e.data) AND (json_extract(e.data, '$.delivery') = 1
                 OR json_extract(e.data, '$.ask.delivery') = 1)))
         ORDER BY i.last_activity_at DESC, i.number DESC`
      )
      .all(item.ownerBotId, item.chatId, item.uid)
      .map((row) => ({ number: Number(row.number), title: String(row.title) }))
  }
}
