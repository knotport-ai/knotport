// The owner's Dismiss: "I don't need this, stop asking". Every event it writes owes no mail, so the bot
// takes no turn for it; the bot reads what happened at its next one (bot-active-work.ts). A dismissed
// delivery closes its item without the owner's acceptance, and a dismissed question goes unanswered while
// its item goes on. The move's own cause keeps it out of `item_reviews`, which repeats an owed decision.
import {
  botItemEventId,
  isOpenBotItemStatus,
  parseBotItemEventId
} from '../../shared/bots/bot-items'
import { botItemDeliveryRevisionMarkOf } from '../../shared/bots/bot-item-delivery-revision'
import { botItemAskIsDelivery } from '../../shared/bots/bot-item-owner-action'
import { BotItemError } from './bot-item-error'
import { BotItemOwnerComments } from './bot-item-owner-comments'
import type { BotItemOwnerActor } from './bot-items-input'
import { openQuestionsOf } from './bot-item-waiting-ask-keep'
import {
  clearableBotItemDeliveries,
  type ClearableDeliveryScope
} from './bot-item-older-deliveries'

export type BotItemDismissal = { uid: string; eventId: number | null; unchanged?: true }

export abstract class BotItemOwnerDismiss extends BotItemOwnerComments {
  /** Dismisses what each item asks its owner, in one transaction. An item that asks nothing, closed ones
   *  included, is left as it is, so a repeat changes nothing. */
  ownerDismiss(
    uids: readonly string[],
    actor: BotItemOwnerActor,
    now = Date.now(),
    /** By uid, the question (`e41`) the owner saw: one the bot has since replaced refuses the call. */
    seenQuestions: Readonly<Record<string, string>> = {}
  ): { items: BotItemDismissal[] } {
    return this.transaction(() => ({
      items: [...new Set(uids)].map((uid) =>
        this.dismissOne(
          uid,
          actor,
          now,
          Object.hasOwn(seenQuestions, uid) ? seenQuestions[uid] : undefined
        )
      )
    }))
  }

  /** Deliveries still waiting though their chat has since settled a later one: what "Clear older
   *  deliveries" dismisses. */
  olderDeliveries(scope: ClearableDeliveryScope, now = Date.now()) {
    return clearableBotItemDeliveries(this.db, scope, now)
  }

  /** Whether the owner's dismissal ended that very question. */
  private wasDismissed(uid: string, question: number): boolean {
    const id = botItemEventId(question)
    return (
      this.db
        .prepare(
          `SELECT 1 FROM item_events WHERE item_uid = ? AND id > ? AND kind = 'status'
             AND json_extract(data, '$.cause') = 'dismissed'
             AND (json_extract(data, '$.question') = ? OR json_extract(data, '$.delivery') = ?)
           LIMIT 1`
        )
        .get(uid, question, id, id) !== undefined
    )
  }

  private dismissOne(
    uid: string,
    actor: BotItemOwnerActor,
    now: number,
    seenQuestion: string | undefined
  ): BotItemDismissal {
    const item = this.requireItem(uid)
    const waitingAsk = isOpenBotItemStatus(item.status) ? this.waitingAsk(item) : null
    const questionId = waitingAsk ?? (item.status === 'needs_you' ? item.questionEvent : null)
    if (seenQuestion !== undefined) {
      const seen = parseBotItemEventId(seenQuestion)
      const current = isOpenBotItemStatus(item.status) ? [waitingAsk, item.questionEvent] : []
      if (seen !== null && !current.includes(seen) && this.wasDismissed(uid, seen)) {
        // A repeat of a dismissal that landed: nothing newer is touched.
        return { uid, eventId: null, unchanged: true }
      }
      if (seen === null || !current.includes(seen)) {
        throw new BotItemError(
          'item_changed',
          `Item ${item.number} is no longer waiting on that question. Check it, then dismiss it again.`
        )
      }
    }
    if (item.status !== 'needs_you' && waitingAsk === null) {
      return { uid, eventId: null, unchanged: true }
    }
    this.endSnooze(uid, actor, now)
    const question = questionId === null ? null : this.botQuestion(questionId)
    if (question && botItemAskIsDelivery(question.data)) {
      this.writeStatus(uid, 'done', null, actor, now)
      const rev = botItemDeliveryRevisionMarkOf(question.data)?.rev
      const moved = {
        from: item.status,
        to: 'done',
        cause: 'dismissed',
        delivery: botItemEventId(question.id),
        ...(rev === undefined ? {} : { rev })
      }
      return { uid, eventId: this.appendEvent(uid, 'status', actor, moved, false, now) }
    }
    const skipped = question ? openQuestionsOf(this.db, uid, question.id) : []
    // An item an answer already moved on keeps its status: only the question still open on it ends.
    const to = item.status === 'needs_you' ? 'working' : item.status
    if (to !== item.status) {
      this.writeStatus(uid, to, null, actor, now)
    }
    const moved = {
      from: item.status,
      to,
      cause: 'dismissed',
      ...(question ? { question: botItemEventId(question.id) } : {}),
      ...(skipped.length > 0 ? { skipped } : {})
    }
    return { uid, eventId: this.appendEvent(uid, 'status', actor, moved, false, now) }
  }
}
