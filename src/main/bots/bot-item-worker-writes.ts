import { isOpenBotItemStatus, type BotItemActor } from '../../shared/bots/bot-items'
import type { BotRequestAsker } from '../../shared/bots/bot-acts-for'
import { rememberWorkerReviews, type WorkerReview } from './bot-item-review'
import { BotItemsRequests } from './bot-items-requests'
import { assertBotItemAttach, type BotItemWait } from './bot-items-tables'
import {
  assertCheckedLinksUnchanged,
  linkWords,
  mailsItemChat,
  prepareBotItemClose,
  uniqueBotItemLinks,
  type BotItemBotActor,
  type BotItemCloseOptions,
  type BotItemLinkInput,
  type BotItemWriteOutcome
} from './bot-items-input'
import type { ItemWaitEnded, ItemWaitFacts } from '../../shared/automations/item-wait-events'
import { eventRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'
import { assertBotItemAcceptance } from './bot-item-acceptance'

/** Knotport's own wait: every worker on the item stopped on its agent's usage limit. */
export const BOT_ITEM_USAGE_LIMIT_WAIT = 'usage-limit'
export abstract class BotItemWorkerWrites extends BotItemsRequests {
  recordWorkerReviews(reviews: readonly WorkerReview[]): void {
    if (reviews.length && !this.readOnly) {
      this.transaction(() => rememberWorkerReviews(this.db, reviews))
    }
  }

  /** Done with an optional note, or canceled with a reason. */
  close(
    uid: string,
    to: 'done' | 'canceled',
    note: string | undefined,
    actor: BotItemBotActor,
    /** Whom the closing chat acts for, kept on the close. */
    actsFor?: readonly BotRequestAsker[],
    now = Date.now(),
    options?: BotItemCloseOptions
  ): BotItemWriteOutcome {
    const { closeNote, forceReason } = prepareBotItemClose(to, note, options)
    return this.transaction(() => {
      const item = this.requireItem(uid)
      this.requireOwnerWrite(item, actor)
      assertCheckedLinksUnchanged(item, this.links(item.uid), options?.checkedLinks)
      // A bot's Done needs its owner's acceptance (bot-item-acceptance.ts); `--force` never stands in.
      if (to === 'done' && options?.ownerGate !== false) {
        assertBotItemAcceptance(item, this.closeFacts(uid, item), {
          force: options?.force,
          deliveriesClose: options?.deliveriesClose
        })
      }
      this.writeStatus(uid, to, null, actor, now, closeNote)
      const data = {
        from: item.status,
        to,
        ...(closeNote ? { note: closeNote } : {}),
        ...(options?.force ? { forced: true } : {}),
        ...(forceReason ? { forceReason } : {}),
        ...(actsFor ? { actsFor } : {})
      }
      const mail = mailsItemChat(item, actor)
      return { uid, eventId: this.appendEvent(uid, 'status', actor, data, mail, now) }
    })
  }

  /** `startedBy`: the agent whose chat started each linked Dispatch, as orchestration records it. */
  link(
    uid: string,
    links: readonly BotItemLinkInput[],
    actor: BotItemBotActor,
    startedBy: Readonly<Record<string, string | null>> = {},
    now = Date.now(),
    /** Linked automations' names and triggers, kept for the Activity once they are gone. */
    automations: readonly ItemWaitFacts[] = []
  ): BotItemWriteOutcome {
    return this.transaction(() => {
      const item = this.requireItem(uid)
      assertBotItemAttach(item, actor, links, (dispatchId) => startedBy[dispatchId] ?? null)
      const existing = this.links(uid)
      const fresh = uniqueBotItemLinks(links).filter(
        (link) => !existing.some((entry) => entry.kind === link.kind && entry.ref === link.ref)
      )
      if (fresh.length === 0) {
        return { uid, eventId: null, unchanged: true }
      }
      const mail = mailsItemChat(item, actor)
      const kept = automations.filter((facts) =>
        fresh.some((link) => link.kind === 'automation' && link.ref === facts.id)
      )
      const data = {
        links: fresh.map(linkWords),
        ...(kept.length > 0 ? { automations: kept } : {})
      }
      let eventId = this.appendEvent(uid, 'linked', actor, data, mail, now)
      this.insertLinks(uid, fresh, eventId)
      // A worker its own bot links picks a Waiting item back up.
      if (
        item.status === 'waiting' &&
        actor.botId === item.ownerBotId &&
        fresh.some((link) => link.kind === 'dispatch')
      ) {
        eventId = this.moveToWorking(item, actor, mail, now)
      }
      return { uid, eventId }
    })
  }

  /** A worker started for an item (`worker-start --item`): linked once, and when the item's own agent
   *  started it, Planned, Waiting or Needs you with no open question moves to In progress; anyone else's never moves it. A
   *  closed item takes no link (a retry keeps its first start's item). `starter`: the starting agent and chat, whose write it is, as
   *  `item link` would be; Knotport's own catch-up when that chat is unknown. */
  linkStartedWorker(
    uid: string,
    dispatchId: string,
    starter: { botId: string | null; chatId: string | null },
    now = Date.now()
  ): number | null {
    return this.transaction(() => {
      const item = this.get(uid)
      if (
        !item ||
        !isOpenBotItemStatus(item.status) ||
        this.links(uid).some((l) => l.kind === 'dispatch' && l.ref === dispatchId)
      ) {
        return null
      }
      const { botId, chatId } = starter
      const actor: BotItemActor =
        botId && chatId ? { kind: 'bot', botId, chatId } : { kind: 'knotport', why: 'worker-start' }
      const mail = mailsItemChat(item, actor)
      const links = { links: [`dispatch:${dispatchId}`], ...(botId ? { starterBotId: botId } : {}) }
      let eventId = this.appendEvent(uid, 'linked', actor, links, mail, now)
      this.insertLinks(uid, [{ kind: 'dispatch', ref: dispatchId }], eventId)
      // A question still open keeps the item on its owner: the answer moves it on.
      if (
        botId === item.ownerBotId &&
        (item.status === 'planned' ||
          item.status === 'waiting' ||
          (item.status === 'needs_you' && this.waitingAsk(item) === null))
      ) {
        eventId = this.moveToWorking(item, actor, mail, now)
      }
      return eventId
    })
  }

  /** Knotport's usage-limit wait: `text` (when it resets) moves an In progress item to Waiting; null moves
   *  one Knotport set Waiting this way back to In progress. Anyone else's status is left alone. */
  usageLimitWait(
    uid: string,
    text: string | null,
    now = Date.now(),
    expectedVersion?: number
  ): number | 'stale' | null {
    return this.transaction(() => {
      const item = this.get(uid)
      if (item && expectedVersion !== undefined && item.version !== expectedVersion) {
        return 'stale'
      }
      const actor: BotItemActor = { kind: 'knotport', why: BOT_ITEM_USAGE_LIMIT_WAIT }
      const wait: BotItemWait | null = text === null ? null : { note: text, waitsOn: 'time' }
      if (item?.status === 'working' && wait) {
        return this.moveToWait(item, wait, actor, false, now)
      }
      if (item?.status !== 'waiting' || item.waitEvent === null) {
        return null
      }
      const row = this.db.prepare('SELECT * FROM item_events WHERE id = ?').get(item.waitEvent)
      const by = row === undefined ? null : eventRecordOf(row).actor
      if (by?.kind !== 'knotport' || by.why !== BOT_ITEM_USAGE_LIMIT_WAIT) {
        return null
      }
      if (wait) {
        return this.waitsAlready(item, wait) ? null : this.moveToWait(item, wait, actor, false, now)
      }
      return this.moveToWorking(item, actor, false, now)
    })
  }

  /** A linked automation ended: one line on each item linking it, owing no mail (its run, if any,
   *  already went to its chat). */
  waitEnded(ended: ItemWaitEnded, now = Date.now()): Pick<BotItemRecord, 'uid' | 'ownerBotId'>[] {
    return this.transaction(() =>
      this.itemsLinking('automation', [ended.id]).flatMap((uid) => {
        const item = this.get(uid)
        if (!item) {
          return []
        }
        this.appendEvent(uid, 'wait_ended', { kind: 'knotport', why: 'wait' }, ended, false, now)
        return [{ uid, ownerBotId: item.ownerBotId }]
      })
    )
  }

  /** Items Knotport set Waiting for a usage limit, linked to a worker or not. */
  usageLimitWaitUids(): string[] {
    return this.db
      .prepare(
        `SELECT items.uid FROM items JOIN item_events ON item_events.id = items.wait_event
         WHERE items.status = 'waiting' AND json_extract(item_events.actor, '$.kind') = 'knotport'
           AND json_extract(item_events.actor, '$.why') = ?`
      )
      .all(BOT_ITEM_USAGE_LIMIT_WAIT)
      .map((row) => String(row.uid))
  }

  private moveToWorking(item: BotItemRecord, actor: BotItemActor, mail: boolean, now: number) {
    this.writeStatus(item.uid, 'working', null, actor, now)
    const moved = { from: item.status, to: 'working' }
    return this.appendEvent(item.uid, 'status', actor, moved, mail, now)
  }
}
