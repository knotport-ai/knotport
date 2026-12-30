// An item nobody but its bot has touched. It is the only kind Knotport closes by itself when what it
// asks is asked somewhere else, so both the check and the close are one write.
import { isBotItemSnoozed, isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { BotItemOwnerDismiss } from './bot-item-owner-dismiss'
import type { BotItemRecord } from './bot-items-schema'

export type BotItemUntouchedClose =
  | 'closed'
  /** Its owner acted on it, or it changed since it was looked at: it stays as it is. */
  | 'kept'
  /** There is no such item, or its own bot closed it before. */
  | 'gone'

export abstract class BotItemUntouched extends BotItemOwnerDismiss {
  /** How the item stands while it only asks; null once its owner has done anything on it, however long
   *  ago, or has put it off for now. */
  untouchedVersion(uid: string, now = Date.now()): number | null {
    const item = this.get(uid)
    return item && this.isUntouched(item, now) ? item.version : null
  }

  /** The same of several. One that is not there has no entry. */
  untouchedVersions(uids: readonly string[], now = Date.now()): Record<string, number | null> {
    return Object.fromEntries(
      [...new Set(uids)]
        .filter((uid) => this.get(uid) !== null)
        .map((uid) => [uid, this.untouchedVersion(uid, now)])
    )
  }

  /** Closes it as canceled, telling nobody. Only as it stood at `version`: any event since, whoever
   *  made it, keeps it open. */
  closeUntouched(
    uid: string,
    version: number | null,
    note: string,
    now = Date.now()
  ): BotItemUntouchedClose {
    return this.transaction(() => {
      const item = this.get(uid)
      if (!item) {
        return 'gone'
      }
      if (!isOpenBotItemStatus(item.status)) {
        return this.movedLastByOwner(uid) ? 'kept' : 'gone'
      }
      if ((version !== null && item.version !== version) || !this.isUntouched(item, now)) {
        return 'kept'
      }
      this.closeQuietly(item, note, now)
      return 'closed'
    })
  }

  /** Closes one whose question its owner answered elsewhere, put off or not. One they already moved on, or
   *  that is closed, stays as it is. */
  closeAsking(uid: string, note: string, now = Date.now()): BotItemUntouchedClose {
    return this.transaction(() => {
      const item = this.get(uid)
      if (item?.status !== 'needs_you') {
        return 'gone'
      }
      this.closeQuietly(item, note, now)
      return 'closed'
    })
  }

  private closeQuietly(item: BotItemRecord, note: string, now: number): void {
    const { uid, status: from } = item
    const actor = { kind: 'bot', botId: item.ownerBotId, chatId: item.chatId } as const
    this.writeStatus(uid, 'canceled', null, actor, now, note)
    this.appendEvent(uid, 'status', actor, { from, to: 'canceled', note }, false, now)
  }

  private isUntouched(item: BotItemRecord, now: number): boolean {
    return (
      item.status === 'needs_you' &&
      !isBotItemSnoozed(item, now) &&
      // Every event it ever had. A snooze that ran out left the question as it was.
      this.db
        .prepare(
          `SELECT 1 FROM item_events WHERE item_uid = ? AND json_extract(actor, '$.kind') = 'owner'
             AND kind NOT IN ('snoozed', 'unsnoozed') LIMIT 1`
        )
        .get(item.uid) === undefined
    )
  }
}
