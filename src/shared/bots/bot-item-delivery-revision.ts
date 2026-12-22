// A delivery's revision: each `bot item deliver` on an item is its next one (v1, v2, ...), recorded on the
// delivery's own comment (`data.revision`) with how far its work got (maturity) and, when the bot names
// them, the commit and branch it hands over. The owner's acceptance names the delivery and revision it
// accepted, so a later revision or new work leaves that acceptance superseded. The ledger below is what
// an item's own view carries: every revision, oldest first, with where the owner's answer left it.
import type { BotChatPerson } from './bot-chat-tree'

/** How far a delivery's work got: only on the bot's machine, pushed, in an open PR, merged, or `none`
 *  for a delivery that is no code change (a document, an answer, a release note). */
export const BOT_ITEM_DELIVERY_MATURITIES = [
  'local-only',
  'pushed',
  'pr-open',
  'merged',
  'none'
] as const
export type BotItemDeliveryMaturity = (typeof BOT_ITEM_DELIVERY_MATURITIES)[number]

/** Where a revision stands: waiting on the owner, accepted, handed back, overtaken by a later revision or
 *  by new work after its acceptance, dismissed: closed by the owner without their acceptance, or delivered:
 *  handed over without asking, which the owner never accepted either. */
export const BOT_ITEM_DELIVERY_OUTCOMES = [
  'pending',
  'accepted',
  'changes-requested',
  'superseded',
  'dismissed',
  'delivered'
] as const
export type BotItemDeliveryOutcome = (typeof BOT_ITEM_DELIVERY_OUTCOMES)[number]

/** The owner's answer to a revision: Accept, Request changes, or their own words, which hand it back too. */
export const BOT_ITEM_DELIVERY_DECISIONS = ['accept', 'request_changes', 'answer'] as const
export type BotItemDeliveryDecision = (typeof BOT_ITEM_DELIVERY_DECISIONS)[number]

/** What a delivery's comment records about itself (`data.revision`). */
export type BotItemDeliveryRevisionMark = {
  rev: number
  maturity?: BotItemDeliveryMaturity
  /** The commit it hands over, as the bot named it. */
  commit?: string
  /** The branch it hands over, as the bot named it. */
  branch?: string
}

/** One revision in the item's delivery and acceptance ledger. */
export type BotItemDeliveryRevision = BotItemDeliveryRevisionMark & {
  /** The delivery's comment event (`e<id>`): what the owner's acceptance names. */
  deliveryId: string
  deliveredAt: number
  outcome: BotItemDeliveryOutcome
  /** The owner's answer; a superseded revision keeps the acceptance it lost. */
  decision?: BotItemDeliveryDecision
  decidedAt?: number
  /** The owner, or the teammate who answered as the owner does. */
  decidedBy?: { kind: 'owner'; person?: BotChatPerson }
  /** When a later revision or new work overtook it. */
  supersededAt?: number
}

/** The commit a delivery names: an abbreviated or full object id. */
export const BOT_ITEM_DELIVERY_COMMIT_PATTERN = /^[0-9a-f]{7,64}$/i
export const BOT_ITEM_DELIVERY_BRANCH_MAX = 200

export function parseBotItemDeliveryMaturity(value: unknown): BotItemDeliveryMaturity | null {
  return BOT_ITEM_DELIVERY_MATURITIES.find((maturity) => maturity === value) ?? null
}

/** What git refuses in a ref name, besides control characters. */
const BRANCH_REFUSED = /[\s~^:?*[\\]/

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

/** A branch name as git takes it, roughly: no spaces or control characters, no leading dash. */
export function isBotItemDeliveryBranch(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= BOT_ITEM_DELIVERY_BRANCH_MAX &&
    !value.startsWith('-') &&
    !BRANCH_REFUSED.test(value) &&
    !hasControlCharacter(value) &&
    !value.includes('..')
  )
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/** The revision a delivery's comment recorded; null for a delivery from before revisions, or none. */
export function botItemDeliveryRevisionMarkOf(
  data: Record<string, unknown>
): BotItemDeliveryRevisionMark | null {
  const raw = data.revision
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const fields: Record<string, unknown> = { ...raw }
  const rev = positiveInteger(fields.rev)
  if (rev === null) {
    return null
  }
  const maturity = parseBotItemDeliveryMaturity(fields.maturity)
  const commit =
    typeof fields.commit === 'string' && BOT_ITEM_DELIVERY_COMMIT_PATTERN.test(fields.commit)
      ? fields.commit
      : null
  const branch =
    typeof fields.branch === 'string' && isBotItemDeliveryBranch(fields.branch)
      ? fields.branch
      : null
  return {
    rev,
    ...(maturity ? { maturity } : {}),
    ...(commit ? { commit } : {}),
    ...(branch ? { branch } : {})
  }
}

/** How far a delivery got, read from its item's linked PRs when the bot did not say: an open or draft PR
 *  is `pr-open`; merged ones with none open are `merged`. Null when no PR's state is known. */
export function inferBotItemDeliveryMaturity(
  prStates: readonly string[]
): BotItemDeliveryMaturity | null {
  if (prStates.some((state) => state === 'open' || state === 'draft')) {
    return 'pr-open'
  }
  return prStates.includes('merged') ? 'merged' : null
}

/** A revision as people read it: `v2`. */
export function botItemDeliveryRevisionName(rev: number): string {
  return `v${rev}`
}

/** The newest revision in a ledger, which alone an acceptance can close the item on. */
export function latestBotItemDeliveryRevision(
  revisions: readonly BotItemDeliveryRevision[] | undefined
): BotItemDeliveryRevision | null {
  return revisions?.at(-1) ?? null
}

/** Where the newest revision stands, as the next step the acceptance gate's refusal asks of the bot; null
 *  before any delivery. Shared with the eval's stand-in host. */
export function botItemRevisionRefusalWords(
  revisions: readonly BotItemDeliveryRevision[]
): string | null {
  const newest = revisions.at(-1)
  if (!newest) {
    return null
  }
  const name = `${botItemDeliveryRevisionName(newest.rev)} (${newest.deliveryId})`
  const next = botItemDeliveryRevisionName(newest.rev + 1)
  switch (newest.outcome) {
    case 'pending':
      return `Delivery ${name} waits on their acceptance; their Accept closes the item.`
    case 'changes-requested':
      return `They sent delivery ${name} back: make the changes, then deliver ${next}.`
    case 'superseded':
      return newest.decision === 'accept'
        ? `They accepted delivery ${name}, but new work came after it, so that acceptance no longer closes the item: deliver ${next} for a fresh one.`
        : `Delivery ${name} was overtaken before they decided: deliver ${next}.`
    case 'accepted':
      return `They accepted delivery ${name}.`
    case 'dismissed':
      return `They dismissed delivery ${name} without accepting it: deliver ${next} only for new work.`
    case 'delivered':
      return `Delivery ${name} was handed over without asking for their acceptance.`
  }
}
