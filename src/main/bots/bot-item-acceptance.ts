// The owner's acceptance gate: a bot may not mark a deliverable item done itself. What makes an item
// deliverable, whether its owner accepted the latest delivery or let the bot close it, and the refusal
// (`owner_acceptance_required`) that `--force` never bypasses. Read from the item's events alone, so the
// store and the RPC guard agree; the guard adds what orchestration knows (when linked workers finished).
// The same pass reads the delivery and acceptance ledger (bot-item-delivery-ledger.ts): each acceptance
// names its delivery, so it closes on that revision alone, and only while nothing newer came.
import {
  botItemCommentImages,
  botItemEventId,
  parseBotItemEventId
} from '../../shared/bots/bot-items'
import { botItemIsDelivery } from '../../shared/bots/bot-item-owner-action'
import {
  botItemRevisionRefusalWords,
  type BotItemDeliveryMaturity,
  type BotItemDeliveryRevision
} from '../../shared/bots/bot-item-delivery-revision'
import type SyncDatabase from '../sqlite/sync-database'
import { BotItemError } from './bot-item-error'
import { BotItemDeliveryLedgerScan, settleBotItemDeliveryLedger } from './bot-item-delivery-ledger'
import { evidenceWords, handOverWords, ledgerRefusalData } from './bot-item-acceptance-words'
import { eventRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'

type Moment = { id: number; at: number }

export type BotItemCloseFacts = {
  /** Workers and PRs ever linked, and comments with files or images: what makes the item deliverable. */
  evidence: { workers: number; prs: number; attachments: number }
  /** The bot declared it a lookup with nothing to hand over (`--self-closing`), as of the latest word. */
  declaredSelfClosing: boolean
  /** The latest hand-over: a worker or PR linked, a bot comment with files, or a delivery posted. */
  latestDelivery: Moment | null
  /** The owner's latest acceptance: their status event to Done with `cause: 'accept'`, and the delivery
   *  (comment event id) it names, when it names one. */
  acceptance: (Moment & { delivery: number | null }) | null
  /** The owner's own word on this item: the bot may close it itself (true) or must have its deliveries
   *  accepted (false). Null when they said neither, so their bot's policy decides (bot-delivery-policy.ts). */
  autoClose: boolean | null
  /** Needs you, on an ask of the bot's the owner has not answered. */
  pendingAsk: boolean
  /** The event that last ended a round of work: the item closed, or its owner sent a delivery back, with
   *  Request changes or in their own words. What was linked up to it belongs to that round, not to what
   *  is delivered next. Null before any. */
  roundEnded: number | null
  /** Every delivery revision, oldest first, with where the owner's answer left it. Without orchestration's
   *  worker settle times: `settleBotItemDeliveryLedger` adds those. */
  revisions: BotItemDeliveryRevision[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function linkCounts(data: Record<string, unknown>): { workers: number; prs: number } {
  const words = Array.isArray(data.links) ? data.links : []
  const count = (prefix: string) =>
    words.filter((word) => typeof word === 'string' && word.startsWith(prefix)).length
  return { workers: count('dispatch:'), prs: count('pr:') }
}

/** The facts from the item's events; `pendingAsk` from the ask the store knows is waiting. */
export function readBotItemCloseFacts(
  db: SyncDatabase,
  item: Pick<BotItemRecord, 'uid' | 'status'>,
  waitingAsk: number | null
): BotItemCloseFacts {
  const facts: BotItemCloseFacts = {
    evidence: { workers: 0, prs: 0, attachments: 0 },
    declaredSelfClosing: false,
    latestDelivery: null,
    acceptance: null,
    autoClose: null,
    pendingAsk: item.status === 'needs_you' && waitingAsk !== null,
    roundEnded: null,
    revisions: []
  }
  const ledger = new BotItemDeliveryLedgerScan()
  const rows = db
    .prepare(
      `SELECT * FROM item_events WHERE item_uid = ?
         AND kind IN ('made', 'linked', 'commented', 'status', 'edited') ORDER BY id`
    )
    .all(item.uid)
  for (const row of rows) {
    const event = eventRecordOf(row)
    const moment = { id: event.id, at: event.createdAt }
    switch (event.kind) {
      case 'made':
      case 'linked': {
        const { workers, prs } = linkCounts(event.data)
        if (workers + prs > 0) {
          facts.evidence.workers += workers
          facts.evidence.prs += prs
          facts.latestDelivery = moment
          ledger.handedOver(moment.at)
        }
        if (event.kind === 'made' && event.data.selfClosing === true) {
          facts.declaredSelfClosing = true
        }
        break
      }
      case 'commented': {
        const files =
          botItemCommentImages(event.data).length +
          (Array.isArray(event.data.admittedFiles) ? event.data.admittedFiles.length : 0)
        if (files > 0) {
          facts.evidence.attachments += files
        }
        // Only the bot's own words hand something over; the owner's files ask for work.
        if (event.actor.kind === 'bot' && (files > 0 || botItemIsDelivery(event.data))) {
          facts.latestDelivery = moment
          if (botItemIsDelivery(event.data)) {
            ledger.delivered(event)
          } else {
            ledger.handedOver(moment.at)
          }
        } else if (event.actor.kind === 'owner' && ledger.answered(event)) {
          facts.roundEnded = event.id
        }
        break
      }
      case 'status': {
        const delivery =
          typeof event.data.delivery === 'string' ? parseBotItemEventId(event.data.delivery) : null
        if (event.data.cause === 'superseded') {
          ledger.replaced(event)
        }
        if (
          event.data.to === 'done' ||
          event.data.to === 'canceled' ||
          (event.actor.kind === 'owner' && event.data.effect === 'request_changes')
        ) {
          facts.roundEnded = event.id
        }
        if (event.actor.kind === 'owner' && event.data.effect === 'request_changes') {
          ledger.sentBack(event, delivery)
        }
        if (event.actor.kind === 'owner' && event.data.to === 'done') {
          if (event.data.cause === 'accept') {
            facts.acceptance = { ...moment, delivery }
            ledger.accepted(event, delivery)
          } else if (event.data.cause === 'dismissed') {
            ledger.dismissed(event, delivery)
          }
        }
        break
      }
      case 'edited': {
        const fields = isRecord(event.data.fields) ? event.data.fields : {}
        const selfClosing = isRecord(fields.selfClosing) ? fields.selfClosing.to : undefined
        if (typeof selfClosing === 'boolean') {
          facts.declaredSelfClosing = selfClosing
        }
        const autoClose = isRecord(fields.autoClose) ? fields.autoClose.to : undefined
        // Only the owner grants it: a bot's own `edited` event never counts.
        if (event.actor.kind === 'owner' && typeof autoClose === 'boolean') {
          facts.autoClose = autoClose
        }
        break
      }
      default:
        break
    }
  }
  facts.revisions = ledger.revisions()
  return facts
}

/** A worker, a PR or an attachment was ever on the item: it is deliverable whatever the bot declared. */
export function hasBotItemDeliverableEvidence(facts: BotItemCloseFacts): boolean {
  const { workers, prs, attachments } = facts.evidence
  return workers + prs + attachments > 0
}

/** Declared a lookup, and nothing on the item says otherwise: the bot may close it itself. */
export function isBotItemSelfClosing(facts: BotItemCloseFacts): boolean {
  return facts.declaredSelfClosing && !hasBotItemDeliverableEvidence(facts)
}

/** Whether the bot may close the item without its owner's acceptance: their word on this item, else what
 *  their bot does with every delivery. */
export function botItemClosesItself(
  facts: Pick<BotItemCloseFacts, 'autoClose'>,
  deliveriesClose: boolean
): boolean {
  return facts.autoClose ?? deliveriesClose
}

/** Local-only work waits for its owner (push, PR or merge) whatever the bot's policy or `--self-closing`
 *  says; only the owner's own word on the item lets it close quietly. */
export function botItemHoldsLocalWork(
  facts: Pick<BotItemCloseFacts, 'autoClose'>,
  maturity: BotItemDeliveryMaturity | null | undefined
): boolean {
  return maturity === 'local-only' && facts.autoClose !== true
}

/** Whether a delivery must ask its owner instead of closing quietly. Work nobody said the state of may
 *  still need their merge, and pushed work does: not even their leave to close the item covers those. */
export function botItemDeliveryAsksOwner(
  facts: Pick<BotItemCloseFacts, 'autoClose'>,
  maturity: BotItemDeliveryMaturity | null | undefined
): boolean {
  return !maturity || maturity === 'pushed' || botItemHoldsLocalWork(facts, maturity)
}

/** The newest delivery asked its owner and still waits on them. Only their answer or another delivery
 *  settles it: the bot moving the item out of Needs you does not. */
function botItemDeliveryUndecided(facts: BotItemCloseFacts): boolean {
  const newest = facts.revisions.at(-1)
  return newest?.outcome === 'pending' && botItemDeliveryAsksOwner(facts, newest.maturity)
}

/** The owner accepted the newest revision, after the latest hand-over (and after any worker that finished
 *  since). An acceptance naming an older delivery never closes on a newer one. */
export function isBotItemAcceptedCurrent(
  facts: BotItemCloseFacts,
  /** When the newest finished worker settled, as orchestration knows it; the store passes none. */
  latestWorkDoneAt: number | null = null
): boolean {
  const { acceptance, latestDelivery } = facts
  if (!acceptance) {
    return false
  }
  const newest = facts.revisions.at(-1)
  if (
    acceptance.delivery !== null &&
    newest &&
    newest.deliveryId !== botItemEventId(acceptance.delivery)
  ) {
    return false
  }
  if (latestDelivery && latestDelivery.id > acceptance.id) {
    return false
  }
  return latestWorkDoneAt === null || acceptance.at > latestWorkDoneAt
}

/** Refuses a bot's `done` on an item its owner has not accepted. `force` closes only a self-closing item
 *  over an open ask; it never stands in for the owner's acceptance. */
export function assertBotItemAcceptance(
  item: Pick<BotItemRecord, 'number'>,
  facts: BotItemCloseFacts,
  options: {
    force?: boolean
    latestWorkDoneAt?: number | null
    /** The bot's own policy; left out, a delivery needs its owner. */
    deliveriesClose?: boolean
  } = {},
  cli = 'knotport'
): void {
  const selfClosing = isBotItemSelfClosing(facts)
  const undecided = botItemDeliveryUndecided(facts)
  const localWork = botItemHoldsLocalWork(facts, facts.revisions.at(-1)?.maturity)
  const closesItself =
    !undecided && !localWork && botItemClosesItself(facts, options.deliveriesClose === true)
  const latestWorkDoneAt = options.latestWorkDoneAt ?? null
  const revisions = settleBotItemDeliveryLedger(facts.revisions, latestWorkDoneAt)
  const data = {
    acceptance: {
      deliverable: !selfClosing,
      evidence: facts.evidence,
      declaredSelfClosing: facts.declaredSelfClosing,
      latestDelivery: facts.latestDelivery ? botItemEventId(facts.latestDelivery.id) : null,
      accepted: facts.acceptance ? botItemEventId(facts.acceptance.id) : null,
      autoClose: closesItself,
      pendingAsk: facts.pendingAsk,
      ...ledgerRefusalData(facts, revisions)
    }
  }
  if (facts.pendingAsk) {
    if (selfClosing && options.force && !undecided) {
      return
    }
    throw new BotItemError(
      'owner_acceptance_required',
      [
        `Item ${item.number} waits on your owner's answer, so it closes once they answer or accept.`,
        undecided
          ? '--force does not close it: its latest delivery waits on them too.'
          : selfClosing
            ? "To close it over the open ask anyway, pass `--force --reason '...'`."
            : `--force does not close it: it has ${evidenceWords(facts)}, so only your owner's acceptance does.`
      ].join(' '),
      data
    )
  }
  if (undecided) {
    const { maturity } = facts.revisions.at(-1)!
    throw new BotItemError(
      'owner_acceptance_required',
      [
        `Item ${item.number} needs your owner's acceptance before it closes: its latest delivery ${maturity ? `is ${maturity}` : 'does not say how far its work got'}, and they have not answered it.`,
        ...[botItemRevisionRefusalWords(revisions)].filter((line) => line !== null),
        `Moving the item to another status does not answer it, and --force does not apply. If the work has got further since, deliver it again and say so: \`${cli} bot item deliver ${item.number} --summary '...' --maturity <pr-open|merged|none>\`.`
      ].join('\n'),
      data
    )
  }
  if (closesItself || (selfClosing && !localWork)) {
    return
  }
  if (isBotItemAcceptedCurrent(facts, latestWorkDoneAt)) {
    return
  }
  const why = localWork
    ? 'its latest delivery is local-only, so your owner decides whether it is pushed.'
    : hasBotItemDeliverableEvidence(facts)
      ? `it has ${evidenceWords(facts)}${facts.acceptance ? ', and the work moved on since they last accepted' : ''}.`
      : 'items are handed over for acceptance unless declared self-closing.'
  const lookup =
    localWork || hasBotItemDeliverableEvidence(facts)
      ? ''
      : ` If this is a lookup or answer with nothing to hand over, declare it first: \`${cli} bot item set ${item.number} --self-closing\` (refused once a worker, PR or attachment is on it).`
  throw new BotItemError(
    'owner_acceptance_required',
    [
      `Item ${item.number} needs your owner's acceptance before it closes: ${why}`,
      ...[botItemRevisionRefusalWords(revisions)].filter((line) => line !== null),
      handOverWords(item.number, cli) + lookup,
      '--force does not apply: it is for closing over open work, never for closing without acceptance.'
    ].join('\n'),
    data
  )
}
