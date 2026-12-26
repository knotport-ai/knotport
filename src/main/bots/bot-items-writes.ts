// A bot commenting, closing and linking its own items (comments go on closed items too, and from the
// bot that made one with `--for`; the rest only on open ones), any agent linking its own work to any
// open item, and Knotport linking a worker started for an item.
import {
  isOpenBotItemStatus,
  type BotItemMailSender,
  type BotItemCommentImage
} from '../../shared/bots/bot-items'
import { BotItemError } from './bot-item-error'
import { assertBotItemVersion } from './bot-items-edits'
import {
  assertBotItemText,
  mailsItemChat,
  type BotItemBotActor,
  type BotItemOwnerActor,
  type BotItemWriteOutcome
} from './bot-items-input'
import { reassignEventData, relativeFileLinkResolutions } from './bot-items-rows'
import type { BotItemReassignOptions, BotItemReassignTarget } from './bot-items-schema'
import { BOT_ITEM_USAGE_LIMIT_WAIT, BotItemWorkerWrites } from './bot-item-worker-writes'
import {
  BOT_ITEM_CHECK_BACK,
  BOT_ITEM_CHECK_BACKS,
  BOT_ITEM_PR_WATCH,
  type BotItemCheckBackCandidate
} from './bot-item-check-back'
export { BOT_ITEM_USAGE_LIMIT_WAIT } from './bot-item-worker-writes'

// When the item last moved: its newest event other than Knotport's check-backs.
const ACTIVE_AT = `(SELECT MAX(e.created_at) FROM item_events e WHERE e.item_uid = i.uid
  AND COALESCE(json_extract(e.actor, '$.why'), '') <> ?)`
const CHECKS_SINCE = `(SELECT COUNT(*) FROM item_events c WHERE c.item_uid = uid AND c.created_at >= active_at
  AND json_extract(c.actor, '$.why') = ?)`
/** How long after the item last moved its next check-back is due; NULL once none is left. */
const dueAfter = (status: 'waiting' | 'working') =>
  `CASE checks ${BOT_ITEM_CHECK_BACKS[status].map((after, n) => `WHEN ${n} THEN ${after}`).join(' ')} END`
// Per open item nothing is moving: when it last moved and the check-backs since. Items an owner holds,
// Knotport's own usage-limit waits and snoozed items are left out, and so is every item whose next
// check-back is not due or that has none left, before the limit: those never crowd out one that is due.
const CHECK_BACK_CANDIDATES_SQL = `SELECT uid, number, owner_bot_id, chat_id, status, active_at, checks FROM (
  SELECT uid, number, owner_bot_id, chat_id, status, active_at, ${CHECKS_SINCE} AS checks
  FROM (SELECT i.uid, i.number, i.owner_bot_id, i.chat_id, i.status, ${ACTIVE_AT} AS active_at
    FROM items i LEFT JOIN item_events w ON w.id = i.wait_event
    WHERE i.status IN ('waiting', 'working') AND i.assignee_kind IS NULL AND i.last_activity_at <= ?
      AND (i.snoozed_until IS NULL OR i.snoozed_until <= ?)
      AND (w.id IS NULL OR COALESCE(json_extract(w.actor, '$.why'), '') <> ?))
  WHERE active_at <= ?)
  WHERE ? - active_at >= CASE status WHEN 'waiting' THEN ${dueAfter('waiting')} ELSE ${dueAfter('working')} END
  ORDER BY active_at LIMIT ?`
const CHECK_BACK_STATE_SQL = `SELECT status, active_at, ${CHECKS_SINCE} AS checks FROM (
  SELECT i.uid, i.status, ${ACTIVE_AT} AS active_at FROM items i WHERE i.uid = ?)`

/** What a check-back was weighed on: written only while the item still stands there. */
export type BotItemCheckBackExpected = Pick<
  BotItemCheckBackCandidate,
  'status' | 'activeAt' | 'checkBacks'
>

export class BotItemsWrites extends BotItemWorkerWrites {
  /** `images` were admitted and claimed on the host first; attachments alone make a comment. */
  comment(
    uid: string,
    commentText: string,
    actor: BotItemBotActor,
    images: readonly BotItemCommentImage[] = [],
    now = Date.now(),
    admittedFiles?: readonly string[]
  ): BotItemWriteOutcome {
    assertBotItemText('text', commentText)
    if (!commentText.trim() && images.length === 0) {
      throw new BotItemError('invalid_argument', 'A comment needs its text.')
    }
    return this.transaction(() => {
      const item = this.requireItem(uid)
      const maker = actor.botId !== item.ownerBotId && actor.botId === item.madeBy?.botId
      // The bot that made it with `--for` comments too, through its caller's bot request, which is
      // the comment's mail.
      if (actor.botId !== item.ownerBotId && !maker) {
        throw new BotItemError(
          'not_owner',
          `Item ${item.number} belongs to another bot. Read it, or ask its bot.`
        )
      }
      const mail = !maker && mailsItemChat(item, actor)
      const data = {
        text: commentText,
        ...(admittedFiles?.length ? { admittedFiles } : {}),
        ...(images.length > 0 ? { images } : {})
      }
      const eventId = this.appendEvent(uid, 'commented', actor, data, mail, now)
      return { uid, eventId }
    })
  }

  reassign(
    uid: string,
    target: BotItemReassignTarget,
    actor: BotItemBotActor | BotItemOwnerActor,
    options: BotItemReassignOptions = {},
    now = Date.now()
  ): BotItemWriteOutcome & { previousOwnerBotId?: string; retryOwnerBotId?: string } {
    assertBotItemText('note', options.note)
    const note = options.note?.trim() || undefined
    return this.transaction(() => {
      const item = this.requireItem(uid)
      if (actor.kind === 'bot') {
        this.requireOwnerWrite(item, actor)
      } else if (!isOpenBotItemStatus(item.status)) {
        throw new BotItemError(
          'item_closed',
          `Item ${item.number} is ${item.status}; reopen it before reassigning.`
        )
      }
      assertBotItemVersion(item, options.expectedVersion)
      const bot = target.kind === 'bot' ? target : null
      const nextChat = bot?.chatId ?? item.chatId
      const same = bot
        ? !item.assigneeKind && item.ownerBotId === bot.botId && item.chatId === nextChat
        : item.assigneeKind === 'owner'
      if (same) {
        return { uid, eventId: null, unchanged: true }
      }
      if (options.fromBotId !== undefined && item.ownerBotId !== options.fromBotId) {
        return { uid, eventId: null, retryOwnerBotId: item.ownerBotId }
      }
      let wake = false
      if (item.reassignEvent !== null) {
        const sql = `UPDATE item_events SET mail = 'sent' WHERE id = ? AND mail = 'owed'`
        this.db.prepare(sql).run(item.reassignEvent)
      }
      if (!bot) {
        const sql = `UPDATE items SET assignee_kind = 'owner', reassign_event = NULL WHERE uid = ?`
        this.db.prepare(sql).run(uid)
      } else {
        this.endSnooze(uid, actor, now)
        if (bot.botId !== item.ownerBotId && options.fromBotFolder) {
          const delSql = `DELETE FROM item_links WHERE item_uid = ? AND kind = 'file' AND ref = ?`
          const insSql = `INSERT OR IGNORE INTO item_links (item_uid, kind, ref, added_event) VALUES (?, 'file', ?, ?)`
          const [del, ins] = [this.db.prepare(delSql), this.db.prepare(insSql)]
          for (const r of relativeFileLinkResolutions(this.links(uid), options.fromBotFolder)) {
            del.run(uid, r.oldRef)
            ins.run(uid, r.nextRef, r.addedEvent)
          }
        }
        const upd = `UPDATE items SET owner_bot_id = ?, chat_id = ?, source = ?, assignee_kind = NULL, reassign_event = NULL WHERE uid = ?`
        const src = JSON.stringify(bot.source ?? item.source)
        this.db.prepare(upd).run(bot.botId, nextChat, src, uid)
        wake = !(actor.kind === 'bot' && actor.botId === bot.botId && actor.chatId === nextChat)
      }
      const data = reassignEventData(item, target, options.fromBotName, note)
      const eventId = this.appendEvent(uid, 'reassigned', actor, data, wake, now)
      if (wake) {
        this.db.prepare(`UPDATE items SET reassign_event = ? WHERE uid = ?`).run(eventId, uid)
      }
      return { uid, eventId, ...(bot ? { previousOwnerBotId: item.ownerBotId } : {}) }
    })
  }

  /** Knotport checking back on an item nothing moved: a line that mails the item's chat (Home once that
   *  chat takes no mail, or only runs in the background), so its bot takes a turn on it. With `expected`,
   *  written only if the item is still where the check-back was weighed: same status, not moved since,
   *  no other check-back meanwhile; otherwise nothing is written. */
  checkBack(
    uid: string,
    text: string,
    now = Date.now(),
    expected?: BotItemCheckBackExpected
  ): BotItemWriteOutcome {
    assertBotItemText('text', text)
    return this.transaction(() => {
      this.requireItem(uid)
      if (expected) {
        const row = this.db
          .prepare(CHECK_BACK_STATE_SQL)
          .get(BOT_ITEM_CHECK_BACK, BOT_ITEM_CHECK_BACK, uid)
        if (
          row?.status !== expected.status ||
          Number(row.active_at) !== expected.activeAt ||
          Number(row.checks) !== expected.checkBacks
        ) {
          return { uid, eventId: null, unchanged: true }
        }
      }
      const actor = { kind: 'knotport', why: BOT_ITEM_CHECK_BACK } as const
      return { uid, eventId: this.appendEvent(uid, 'commented', actor, { text }, true, now) }
    })
  }

  /** Open items whose next check-back is due now, oldest first, with their check-backs since. */
  checkBackCandidates(now: number, idleFor: number, limit = 200): BotItemCheckBackCandidate[] {
    const before = now - idleFor
    return this.db
      .prepare(CHECK_BACK_CANDIDATES_SQL)
      .all(
        BOT_ITEM_CHECK_BACK,
        BOT_ITEM_CHECK_BACK,
        before,
        now,
        BOT_ITEM_USAGE_LIMIT_WAIT,
        before,
        now,
        limit
      )
      .map((row) => ({
        uid: String(row.uid),
        number: Number(row.number),
        ownerBotId: String(row.owner_bot_id),
        chatId: String(row.chat_id),
        status: row.status === 'waiting' ? 'waiting' : 'working',
        activeAt: Number(row.active_at),
        checkBacks: Number(row.checks)
      }))
  }

  /** Knotport's word that a pull request the item watches moved (merged, closed, its checks failed): a line
   *  that mails the item's chat, so its bot takes a turn on it. */
  prWatchNote(
    uid: string,
    text: string,
    prWatch: { pr: string; event: string },
    now = Date.now()
  ): BotItemWriteOutcome {
    assertBotItemText('text', text)
    return this.transaction(() => {
      this.requireItem(uid)
      const actor = { kind: 'knotport', why: BOT_ITEM_PR_WATCH } as const
      const data = { text, prWatch }
      return { uid, eventId: this.appendEvent(uid, 'commented', actor, data, true, now) }
    })
  }

  /** Knotport's own line on an item, such as why a worker started for it had to start in a terminal.
   *  It mails no chat: the starter already read the same reason in its receipt. */
  knotportComment(
    uid: string,
    text: string,
    why: string,
    now = Date.now(),
    sender?: BotItemMailSender
  ): BotItemWriteOutcome {
    assertBotItemText('text', text)
    return this.transaction(() => {
      this.requireItem(uid)
      const eventId = this.appendEvent(
        uid,
        'commented',
        { kind: 'knotport', why },
        sender ? { text, sender, purpose: 'status' } : { text },
        false,
        now
      )
      return { uid, eventId }
    })
  }
}
