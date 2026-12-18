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
import { BotItemWorkerWrites } from './bot-item-worker-writes'
export { BOT_ITEM_USAGE_LIMIT_WAIT } from './bot-item-worker-writes'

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
