// Whether an alert goes out now or waits. Pure and fixed: what was learned only changes the guess at
// what the owner is doing, never these rules. Whatever is unknown goes out, as it always did.
import type { AttentionCategory, AttentionSettings } from './attention-settings'
import { isColdStart, type RhythmProfile } from './rhythm-profile'
import { learnedSleepAt } from './rhythm-model'

const MINUTE_MS = 60_000
/** How long before its deadline an alert stops waiting, so there is still time to answer it. */
export const DEADLINE_LEAD_MS = 60 * MINUTE_MS

export type QuietHours = { from: string; to: string }

/** What stands still until the owner answers. 'hard': all of that work, while its time runs out or
 *  someone outside waits. 'soft': one thing, and the rest goes on. 'note': nothing. */
export type AttentionBlocking = 'hard' | 'soft' | 'note'

/** What stands still behind each kind of alert. A write or an access request that needs a yes stops all of
 *  that work and runs out, or keeps someone outside waiting; an agent that asks stops one thing. */
export const BLOCKING_OF: Readonly<Record<AttentionCategory, AttentionBlocking>> = {
  approvals: 'hard',
  questions: 'soft',
  briefings: 'soft',
  people: 'note',
  problems: 'note',
  updates: 'note'
}

export type AttentionEvent = {
  category: AttentionCategory
  blocking: AttentionBlocking
  /** When the owner can no longer answer it. */
  deadlineAt?: number
  /** By when to tell them, if that is not the usual hour before. */
  tellBy?: number
  /** The owner asked for this very alert, so nothing holds it. */
  ownerAsked?: boolean
  /** Quiet hours the owner set for whoever asks, already in effect; they end at `until`. */
  quietUntil?: number | null
}

export type AttentionMoment = {
  now: number
  timeZone: string
  profile: RhythmProfile | null
  settings: AttentionSettings
  /** False: at this computer now. Undefined: it can't be told. */
  desktopAway: boolean | undefined
}

export type AttentionHoldReason = 'do_not_disturb' | 'asleep' | 'quiet_hours'
export type AttentionSendReason =
  | 'nothing_against'
  | 'owner_asked'
  | 'hard_block'
  | 'let_through'
  | 'deadline'

export type AttentionDecision =
  | { hold: false; reason: AttentionSendReason }
  | { hold: true; reason: AttentionHoldReason; until: number }

const SEND: AttentionDecision = { hold: false, reason: 'nothing_against' }

/** What keeps the owner from being disturbed now, apart from what the alert is. */
function quietNow(
  event: AttentionEvent,
  moment: AttentionMoment
): { reason: AttentionHoldReason; until: number } | null {
  const { now, settings, profile } = moment
  if (settings.doNotDisturbUntil !== null && now < settings.doNotDisturbUntil) {
    return { reason: 'do_not_disturb', until: settings.doNotDisturbUntil }
  }
  // Someone at this computer is awake, whatever was learned; and not knowing is no reason to hold.
  if (moment.desktopAway !== true || isColdStart(profile)) {
    return null
  }
  const sleep = learnedSleepAt(profile, now, moment.timeZone)
  if (sleep?.confidence === 'high') {
    return { reason: 'asleep', until: sleep.until }
  }
  return event.quietUntil && now < event.quietUntil
    ? { reason: 'quiet_hours', until: event.quietUntil }
    : null
}

/** What the rules say of an alert, whether or not the owner turned holding on. */
export function routeAttention(event: AttentionEvent, moment: AttentionMoment): AttentionDecision {
  if (event.ownerAsked) {
    return { hold: false, reason: 'owner_asked' }
  }
  const quiet = quietNow(event, moment)
  if (!quiet) {
    return SEND
  }
  // Nothing learned or set for a bot delays it. The owner's own Do Not Disturb is their word, though.
  if (event.blocking === 'hard' && quiet.reason !== 'do_not_disturb') {
    return { hold: false, reason: 'hard_block' }
  }
  if (moment.settings.letThrough.includes(event.category)) {
    return { hold: false, reason: 'let_through' }
  }
  const latest = event.tellBy ?? (event.deadlineAt ?? Infinity) - DEADLINE_LEAD_MS
  return moment.now >= latest
    ? { hold: false, reason: 'deadline' }
    : { hold: true, reason: quiet.reason, until: Math.min(quiet.until, latest) }
}

/** Whether a decision changes anything. With holding off only the owner's own Do Not Disturb does. */
export function attentionApplies(
  decision: AttentionDecision,
  settings: Pick<AttentionSettings, 'holding'>
): decision is Extract<AttentionDecision, { hold: true }> {
  return decision.hold && (settings.holding || decision.reason === 'do_not_disturb')
}
