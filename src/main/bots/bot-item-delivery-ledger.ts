// The delivery and acceptance ledger: every revision a bot handed over on an item (`bot item deliver`),
// oldest first, with where the owner's answer left it. Read from the item's events alone, in the same pass
// as the acceptance gate's facts (bot-item-acceptance.ts), so the gate and the item's view agree:
// - each delivery comment is the next revision; one recorded before revisions numbers by its place;
// - the owner's acceptance names the delivery it accepted, so it binds to that revision alone;
// - a later revision supersedes an earlier one still waiting, and any new hand-over (a worker or PR
//   linked, a bot's files, another delivery) or a worker settling supersedes an accepted one;
// - the owner's dismissal names its delivery too, and is no acceptance: that revision stays dismissed;
// - a quiet delivery asks nothing, so it stands as delivered until a later one or the owner sends it back.
import { botItemEventId, parseBotItemEventId } from '../../shared/bots/bot-items'
import { botItemAnswerEffect } from '../../shared/bots/bot-item-delivery'
import { botItemIsQuietDelivery } from '../../shared/bots/bot-item-owner-action'
import {
  botItemDeliveryRevisionMarkOf,
  type BotItemDeliveryRevision,
  type BotItemDeliveryRevisionMark
} from '../../shared/bots/bot-item-delivery-revision'
import type SyncDatabase from '../sqlite/sync-database'
import type { BotItemEventRecord } from './bot-items-records'

type Entry = { id: number; ask: Record<string, unknown>; revision: BotItemDeliveryRevision }

function decidedBy(event: BotItemEventRecord): BotItemDeliveryRevision['decidedBy'] {
  return event.actor.kind === 'owner'
    ? { kind: 'owner', ...(event.actor.person ? { person: event.actor.person } : {}) }
    : undefined
}

/** Builds the ledger from the item's events, fed in id order. */
export class BotItemDeliveryLedgerScan {
  private readonly entries: Entry[] = []
  private readonly byId = new Map<number, Entry>()

  /** A bot's delivery comment: the next revision, which supersedes any earlier one the owner left undecided. */
  delivered(event: BotItemEventRecord): void {
    this.handedOver(event.createdAt)
    this.supersede(['pending', 'delivered'], event.createdAt)
    const mark = botItemDeliveryRevisionMarkOf(event.data)
    const previous = this.entries.at(-1)?.revision.rev ?? 0
    const rev = mark && mark.rev > previous ? mark.rev : previous + 1
    const entry: Entry = {
      id: event.id,
      ask: event.data,
      revision: {
        ...mark,
        rev,
        deliveryId: botItemEventId(event.id),
        deliveredAt: event.createdAt,
        outcome: botItemIsQuietDelivery(event.data) ? 'delivered' : 'pending'
      }
    }
    this.entries.push(entry)
    this.byId.set(event.id, entry)
  }

  /** New work reached the item after an acceptance: what was accepted no longer stands for it. */
  handedOver(at: number): void {
    this.supersede(['accepted'], at)
  }

  /** Another item replaced this one: a revision still waiting is no longer the owner's to decide. */
  replaced(event: BotItemEventRecord): void {
    this.supersede(['pending'], event.createdAt)
  }

  private supersede(outcomes: readonly BotItemDeliveryRevision['outcome'][], at: number): void {
    for (const { revision } of this.entries) {
      if (outcomes.includes(revision.outcome)) {
        revision.outcome = 'superseded'
        revision.supersededAt = at
      }
    }
  }

  /** The owner reopened an item a quiet delivery had closed: that revision goes back for changes. */
  sentBack(event: BotItemEventRecord, delivery: number | null): void {
    const revision = delivery === null ? undefined : this.byId.get(delivery)?.revision
    if (revision?.outcome !== 'delivered') {
      return
    }
    revision.outcome = 'changes-requested'
    revision.decision = 'request_changes'
    revision.decidedAt = event.createdAt
    revision.decidedBy = decidedBy(event)
  }

  /** The owner's acceptance, bound to the delivery it names; an older one it names stays superseded. */
  accepted(event: BotItemEventRecord, delivery: number | null): void {
    const entry = delivery === null ? undefined : this.byId.get(delivery)
    if (!entry) {
      return
    }
    const { revision } = entry
    const newest = this.entries.at(-1) === entry
    revision.decision = 'accept'
    revision.decidedAt = event.createdAt
    revision.decidedBy = decidedBy(event)
    revision.outcome = newest ? 'accepted' : 'superseded'
    if (newest) {
      delete revision.supersededAt
    }
  }

  /** The owner's comment answering a delivery. Accept is left to the status event it writes, which
   *  closes the item; Request changes and their own words hand the revision back. True when this answer
   *  is what sent it back, so never for an answer to another question or to a revision already overtaken. */
  answered(event: BotItemEventRecord): boolean {
    const answers = typeof event.data.answers === 'string' ? event.data.answers : null
    const id = answers === null ? null : parseBotItemEventId(answers)
    const entry = id === null ? undefined : this.byId.get(id)
    if (!entry || event.actor.kind !== 'owner') {
      return false
    }
    const line = typeof event.data.questionLine === 'number' ? event.data.questionLine : undefined
    const text = typeof event.data.text === 'string' ? event.data.text : ''
    const effect = botItemAnswerEffect(entry.ask, line, text)
    if (effect === 'accept') {
      return false
    }
    const { revision } = entry
    revision.decision = effect === 'request_changes' ? 'request_changes' : 'answer'
    revision.decidedAt = event.createdAt
    revision.decidedBy = decidedBy(event)
    if (revision.outcome === 'superseded' || revision.outcome === 'changes-requested') {
      return false
    }
    revision.outcome = 'changes-requested'
    return true
  }

  /** The owner dismissed the delivery it names: closed without their acceptance. */
  dismissed(event: BotItemEventRecord, delivery: number | null): void {
    const revision = delivery === null ? undefined : this.byId.get(delivery)?.revision
    if (revision?.outcome !== 'pending') {
      return
    }
    revision.outcome = 'dismissed'
    revision.decidedAt = event.createdAt
    revision.decidedBy = decidedBy(event)
  }

  /** Whether the event id is a revision of this ledger. */
  has(id: number): boolean {
    return this.byId.has(id)
  }

  revisions(): BotItemDeliveryRevision[] {
    return this.entries.map(({ revision }) => ({ ...revision }))
  }
}

/** The ledger once orchestration says when the newest linked worker settled: a worker that finished after
 *  the owner accepted hands over again, so that acceptance is superseded too. */
export function settleBotItemDeliveryLedger(
  revisions: readonly BotItemDeliveryRevision[],
  latestWorkDoneAt: number | null
): BotItemDeliveryRevision[] {
  return revisions.map((revision) =>
    revision.outcome === 'accepted' &&
    latestWorkDoneAt !== null &&
    revision.decidedAt !== undefined &&
    latestWorkDoneAt > revision.decidedAt
      ? { ...revision, outcome: 'superseded', supersededAt: latestWorkDoneAt }
      : revision
  )
}

/** A SQL count or maximum: 0 for none (NULL) or anything that is not a finite number. */
function sqlNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** The revision the next `bot item deliver` on the item records: one past every delivery before it. */
export function nextBotItemDeliveryRevision(
  db: SyncDatabase,
  uid: string,
  fingerprint: Omit<BotItemDeliveryRevisionMark, 'rev'> = {}
): BotItemDeliveryRevisionMark {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count, MAX(json_extract(data, '$.revision.rev')) AS top
         FROM item_events WHERE item_uid = ? AND kind = 'commented'
           AND json_extract(actor, '$.kind') = 'bot'
           AND (json_extract(data, '$.ask.delivery') = 1 OR json_extract(data, '$.delivery') = 1)`
    )
    .get(uid)
  return {
    rev: Math.max(sqlNumber(row?.count), sqlNumber(row?.top)) + 1,
    ...(fingerprint.maturity ? { maturity: fingerprint.maturity } : {}),
    ...(fingerprint.commit ? { commit: fingerprint.commit } : {}),
    ...(fingerprint.branch ? { branch: fingerprint.branch } : {})
  }
}
