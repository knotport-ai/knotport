// A delivery that asks nothing (`bot item deliver`, when its owner does not accept deliveries): the result
// is recorded as the item's next revision and, once its work clears, the item closes in the same write. No
// question, so it never enters Needs you; the owner reads it as they read a comment, and Request changes on
// it reopens the item.
import { botItemAskIsDelivery } from '../../shared/bots/bot-item-owner-action'
import type { BotItemDeliveryRevisionMark } from '../../shared/bots/bot-item-delivery-revision'
import {
  botItemEventId,
  type BotItemCommentImage,
  type BotItemStatus
} from '../../shared/bots/bot-items'
import type { BotRequestAsker } from '../../shared/bots/bot-acts-for'
import { BotItemError } from './bot-item-error'
import { assertBotItemVersion } from './bot-item-edit-validation'
import { botItemClosesItself, botItemDeliveryAsksOwner } from './bot-item-acceptance'
import { nextBotItemDeliveryRevision } from './bot-item-delivery-ledger'
import { BotItemsEdits } from './bot-items-edits'
import { itemRef } from './bot-item-supersedes'
import {
  assertBotItemText,
  assertCheckedLinksUnchanged,
  mailsItemChat,
  type BotItemBotActor,
  type BotItemWriteOutcome
} from './bot-items-input'
import { eventRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'

export type BotItemQuietDeliveryInput = {
  expectedVersion?: number
  summary: string
  revision?: Omit<BotItemDeliveryRevisionMark, 'rev'>
  images?: readonly BotItemCommentImage[]
  admittedFiles?: readonly string[]
  /** The bot's own policy, which the owner's word on the item overrides. */
  deliveriesClose: boolean
  /** The close guard found nothing open on these links; absent, the delivery is recorded and the item
   *  stays open. */
  checkedLinks?: readonly string[]
  /** The bot's own open items this delivery replaces, by uid. */
  supersedes?: readonly string[]
  /** Whom the delivering chat acts for, kept on the close. */
  closedFor?: readonly BotRequestAsker[]
  /** The pull requests the delivery names, linked in the same write. */
  linkPrs?: readonly string[]
}

export type BotItemQuietDeliveryOutcome = BotItemWriteOutcome & {
  status: BotItemStatus
  /** The question of the bot's own that still waits on its owner, which keeps the item open. */
  openQuestion: string | null
}

/** The next revision of a done item is delivered on it, as `set` would reopen it; a canceled one stays
 *  dropped until someone reopens it. */
export function quietDeliveryReopens(item: BotItemRecord): 'working' | undefined {
  return item.status === 'done' ? 'working' : undefined
}

export class BotItemQuietDelivery extends BotItemsEdits {
  deliverQuietly(
    uid: string,
    input: BotItemQuietDeliveryInput,
    actor: BotItemBotActor,
    now = Date.now()
  ): BotItemQuietDeliveryOutcome {
    assertBotItemText('text', input.summary)
    return this.transaction(() => this.writeQuietDelivery(uid, input, actor, now))
  }

  private writeQuietDelivery(
    uid: string,
    input: BotItemQuietDeliveryInput,
    actor: BotItemBotActor,
    now: number
  ): BotItemQuietDeliveryOutcome {
    const item = this.requireItem(uid)
    this.requireOwnerWrite(item, actor, quietDeliveryReopens(item))
    assertBotItemVersion(item, input.expectedVersion)
    this.linkDeliveredPrs(item, input.linkPrs, actor, now)
    const facts = this.closeFacts(uid, item)
    const maturity = input.revision?.maturity
    if (botItemDeliveryAsksOwner(facts, maturity)) {
      throw new BotItemError(
        'owner_acceptance_required',
        `Item ${item.number} is delivered ${maturity ?? 'without its maturity'}, so it waits for your owner instead of closing quietly.`
      )
    }
    if (!botItemClosesItself(facts, input.deliveriesClose)) {
      throw new BotItemError(
        'item_changed',
        `Your owner now accepts deliveries on item ${item.number}. Run the command again.`
      )
    }
    const question = this.openQuestionOf(item)
    const revision = nextBotItemDeliveryRevision(this.db, uid, input.revision)
    const replaced = this.supersedable(input.supersedes, actor, item)
    const mail = mailsItemChat(item, actor)
    const comment = this.appendEvent(
      uid,
      'commented',
      actor,
      {
        text: input.summary,
        delivery: true,
        revision,
        ...(replaced.length > 0 ? { supersedes: replaced.map(itemRef) } : {}),
        ...(input.images?.length ? { images: input.images } : {}),
        ...(input.admittedFiles?.length ? { admittedFiles: input.admittedFiles } : {})
      },
      mail,
      now
    )
    const deliveryId = botItemEventId(comment)
    const closes = input.checkedLinks !== undefined && question === null
    if (closes) {
      assertCheckedLinksUnchanged(item, this.links(uid), input.checkedLinks)
    }
    const to = closes ? 'done' : this.stillOpenStatus(item, question)
    let eventId = comment
    if (to !== item.status) {
      this.writeStatus(uid, to, null, actor, now)
      const moved = {
        from: item.status,
        to,
        ...(closes
          ? {
              cause: 'delivered',
              delivery: deliveryId,
              rev: revision.rev,
              ...(input.closedFor ? { actsFor: input.closedFor } : {})
            }
          : {})
      }
      eventId = this.appendEvent(uid, 'status', actor, moved, mail, now)
    }
    const superseded = this.supersede(replaced, itemRef(item), actor, now)
    return {
      uid,
      eventId,
      ...(superseded.length > 0 ? { superseded } : {}),
      delivery: { deliveryId, ...revision },
      status: to,
      openQuestion: question === null ? null : botItemEventId(question)
    }
  }

  /** The bot's own question still waiting on its owner; an earlier delivery is overtaken, not waiting. */
  private openQuestionOf(item: BotItemRecord): number | null {
    const waiting = item.status === 'needs_you' ? this.waitingAsk(item) : null
    if (waiting === null) {
      return null
    }
    const row = this.db.prepare('SELECT * FROM item_events WHERE id = ?').get(waiting)
    return row !== undefined && botItemAskIsDelivery(eventRecordOf(row).data) ? null : waiting
  }

  /** Where a delivery that cannot close leaves the item: at work, unless a question keeps it on its owner
   *  or it already waits on something. */
  private stillOpenStatus(item: BotItemRecord, question: number | null): BotItemStatus {
    return question !== null || item.status === 'waiting' ? item.status : 'working'
  }
}
