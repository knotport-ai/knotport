import {
  BOT_ITEM_LIMITS,
  botItemEventId,
  isOpenBotItemStatus,
  type BotItemStatus
} from '../../shared/bots/bot-items'
import { botItemAskIsDelivery } from '../../shared/bots/bot-item-owner-action'
import { botItemDeliveryRevisionMarkOf } from '../../shared/bots/bot-item-delivery-revision'
import { BOT_ITEM_SNOOZE_MAX_MS } from '../../shared/bots/bot-item-snooze'
import { BotItemError } from './bot-item-error'
import {
  BOT_ITEM_EVENT_NOT_BY_VIEWER,
  BOT_ITEM_OWNER_VIEWER,
  botItemAuthorViewer
} from './bot-item-author'
import { assertBotItemText, botItemWaitText, type BotItemOwnerActor } from './bot-items-input'
import { eventRecordOf } from './bot-items-rows'
import type { BotItemMail } from './bot-items-schema'
import type { BotItemWait } from './bot-items-tables'
import { BotItemStarts } from './bot-item-starts'
import { botItemClosesItself } from './bot-item-acceptance'

const OWED_MAIL_PAGE = 50

export type BotItemOwnerStatusInput = {
  uids: readonly string[]
  to: BotItemStatus
  reason?: string
  comment?: string
  /** With Waiting, which needs it: what it waits on. */
  note?: string
}

export type BotItemOwnerOutcome = { uid: string; eventId: number | null; woke: boolean }

export type BotItemOwnerSnoozeInput = {
  /** Each item with the newest event by anyone but the owner that the owner's view showed. */
  items: readonly { uid: string; othersLastEventId: number }[]
  /** Null brings the items back. */
  until: number | null
}

export class BotItemsOwner extends BotItemStarts {
  /** One status for every item named, each its own event, in one transaction. */
  ownerStatus(
    input: BotItemOwnerStatusInput,
    actor: BotItemOwnerActor,
    now = Date.now()
  ): { items: BotItemOwnerOutcome[] } {
    assertBotItemText('note', input.reason)
    assertBotItemText('text', input.comment)
    const wait =
      input.to === 'waiting'
        ? {
            note: botItemWaitText(input.note, {
              missing: 'Say what it waits on.',
              tooLong: `Keep what it waits on to one line, up to ${BOT_ITEM_LIMITS.wait} characters.`
            })
          }
        : null
    return this.transaction(() => ({
      items: input.uids.map((uid) => this.writeOwnerStatus(uid, input, wait, actor, now))
    }))
  }

  private writeOwnerStatus(
    uid: string,
    input: BotItemOwnerStatusInput,
    wait: BotItemWait | null,
    actor: BotItemOwnerActor,
    now: number
  ): BotItemOwnerOutcome {
    const item = this.requireItem(uid)
    const comment = input.comment?.trim()
      ? this.writeOwnerComment(item, input.comment, actor, now)
      : null
    if (item.status === input.to && (wait === null || this.waitsAlready(item, wait))) {
      if (comment !== null) {
        this.endSnooze(uid, actor, now)
      }
      return { uid, eventId: comment, woke: comment !== null }
    }
    this.endSnooze(uid, actor, now)
    if (wait !== null) {
      return { uid, eventId: this.moveToWait(item, wait, actor, true, now), woke: true }
    }
    const closing = input.to === 'done' || input.to === 'canceled'
    // Reopening what a quiet delivery closed sends that revision back, as Request changes does.
    const sentBack = closing || item.status !== 'done' ? {} : this.quietDeliveryOf(uid)
    const note = closing ? (input.reason?.trim() ? input.reason : null) : null
    this.writeStatus(uid, input.to, input.to === 'needs_you' ? comment : null, actor, now, note)
    // The owner marking an item done is their acceptance of it; a delivery waiting is what they accepted.
    const question =
      input.to === 'done' && item.status === 'needs_you' && item.questionEvent !== null
        ? this.botQuestion(item.questionEvent)
        : null
    const rev = question ? botItemDeliveryRevisionMarkOf(question.data)?.rev : undefined
    const accepted =
      input.to === 'done'
        ? {
            cause: 'accept',
            ...(question && botItemAskIsDelivery(question.data)
              ? { delivery: botItemEventId(question.id), ...(rev === undefined ? {} : { rev }) }
              : {})
          }
        : {}
    const data = {
      from: item.status,
      to: input.to,
      ...(note ? { note } : {}),
      ...accepted,
      ...sentBack
    }
    return { uid, eventId: this.appendEvent(uid, 'status', actor, data, true, now), woke: true }
  }

  /** What reopening names when the item's newest delivery was a quiet one, still standing; empty otherwise. */
  private quietDeliveryOf(uid: string): Record<string, unknown> {
    const newest = this.closeFacts(uid).revisions.at(-1)
    return newest?.outcome === 'delivered'
      ? { effect: 'request_changes', delivery: newest.deliveryId, rev: newest.rev }
      : {}
  }

  /** The owner lets the bot close the item itself once its work clears, or takes that back. Only this
   *  write grants it: a bot's own `edited` event never counts (bot-item-acceptance.ts). */
  ownerAutoClose(
    uid: string,
    autoClose: boolean,
    actor: BotItemOwnerActor,
    now = Date.now(),
    /** What the item does without a word of the owner's own: their bot's policy. */
    deliveriesClose = false
  ): { uid: string; eventId: number | null; unchanged?: boolean } {
    return this.transaction(() => {
      const item = this.requireItem(uid)
      if (!isOpenBotItemStatus(item.status)) {
        throw new BotItemError('item_closed', `Item ${item.number} is closed.`)
      }
      const from = botItemClosesItself(this.closeFacts(uid, item), deliveriesClose)
      if (from === autoClose) {
        return { uid, eventId: null, unchanged: true }
      }
      const fields = { autoClose: { from, to: autoClose } }
      return { uid, eventId: this.appendEvent(uid, 'edited', actor, { fields }, true, now) }
    })
  }

  /** Snoozes the items until a time, or brings them back; the bot reads it, no mail. A snooze is refused
   *  when the bot moved an item after the owner's view read it, so a new question is never hidden unseen. */
  ownerSnooze(
    input: BotItemOwnerSnoozeInput,
    actor: BotItemOwnerActor,
    now = Date.now()
  ): { items: { uid: string; eventId: number | null }[] } {
    const { until } = input
    if (until !== null && (until <= now || until > now + BOT_ITEM_SNOOZE_MAX_MS)) {
      throw new BotItemError('invalid_argument', 'Snooze until a time within the next year.')
    }
    return this.transaction(() => ({
      items: input.items.map(({ uid, othersLastEventId }) => {
        const item = this.requireItem(uid)
        if (!isOpenBotItemStatus(item.status)) {
          throw new BotItemError('item_closed', `Item ${item.number} is closed.`)
        }
        if (until !== null && this.movedBySomeoneElse(uid, othersLastEventId, actor)) {
          throw new BotItemError(
            'item_changed',
            `Item ${item.number} changed since you looked. Check it, then snooze it again.`
          )
        }
        if (until === null && (item.snoozedUntil === null || item.snoozedUntil <= now)) {
          return { uid, eventId: null }
        }
        this.writeSnooze(uid, until)
        const eventId =
          until === null
            ? this.appendEvent(uid, 'unsnoozed', actor, {}, false, now)
            : this.appendEvent(uid, 'snoozed', actor, { until }, false, now)
        return { uid, eventId }
      })
    }))
  }

  /** A status change by anyone but the owner after the event the owner's view showed: a new question,
   *  a close or a move. Comments, edits and links neither wake a snooze nor refuse one. */
  private movedBySomeoneElse(uid: string, afterEventId: number, actor: BotItemOwnerActor): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM item_events WHERE item_uid = ? AND id > ? AND kind = 'status'
           AND ${BOT_ITEM_EVENT_NOT_BY_VIEWER} LIMIT 1`
      )
      .get(uid, afterEventId, botItemAuthorViewer(actor) ?? BOT_ITEM_OWNER_VIEWER)
    return row !== undefined
  }

  /** The newest event on this bot's items: what the owner has seen once its Items tab opens. */
  latestEventId(botId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(last_event_id), 0) AS id FROM items WHERE owner_bot_id = ?')
      .get(botId)
    return Number(row?.id ?? 0)
  }

  /** Mail the host still owes, a page of writes after `afterAction`, oldest first: one per write
   *  and chat. `through` is the page's last write, or null when none are left. */
  owedMail(afterAction: number): { mails: BotItemMail[]; through: number | null } {
    const rows = this.db
      .prepare(
        `SELECT * FROM item_events WHERE mail = 'owed' AND action IN (
           SELECT DISTINCT action FROM item_events WHERE mail = 'owed' AND action > ?
            ORDER BY action LIMIT ?)
          ORDER BY id`
      )
      .all(afterAction, OWED_MAIL_PAGE)
    const mails = new Map<string, BotItemMail>()
    let through: number | null = null
    for (const row of rows) {
      const event = eventRecordOf(row)
      const item = this.get(event.itemUid)
      through = Math.max(through ?? 0, Number(row.action))
      if (!item) {
        continue
      }
      const key = `${String(row.action)} ${item.ownerBotId} ${item.chatId}`
      const mail = mails.get(key)
      if (mail) {
        mail.changes.push({ event, item })
      } else {
        mails.set(key, {
          id: event.id,
          ownerBotId: item.ownerBotId,
          chatId: item.chatId,
          changes: [{ event, item }]
        })
      }
    }
    return { mails: [...mails.values()], through }
  }

  markMailSent(eventIds: readonly number[]): void {
    this.transaction(() => {
      this.db
        .prepare(
          "UPDATE item_events SET mail = 'sent' WHERE mail = 'owed' AND id IN (SELECT value FROM json_each(?))"
        )
        .run(JSON.stringify(eventIds))
    })
  }
}
