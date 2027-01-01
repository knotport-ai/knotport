// Past alerts put through today's rules: what would have waited, and how the owner's days looked
// without them. The settings preview and the offline report both read this.
import {
  ATTENTION_CATEGORIES,
  type AttentionCategory,
  type AttentionSettings
} from './attention-settings'
import { routeAttention, type AttentionEvent } from './attention-router'
import { learnedSleepAt } from './rhythm-model'
import type { RhythmProfile } from './rhythm-profile'

const DAY_MS = 24 * 60 * 60_000
const SOON_MS = 10 * 60_000
/** Something the owner did this recently puts them at a computer or a phone. */
const PRESENT_MS = 15 * 60_000

export type PastAlert = AttentionEvent & {
  at: number
  /** Whether this computer was away then; undefined when nobody wrote it down. */
  away?: boolean
  /** For one that can be answered: when it was, or null while it was not. */
  answeredAt?: number | null
  /** It really waited, because holding was on. */
  held?: boolean
}

export type AttentionReplay = {
  /** The span it covers, at least one day. */
  days: number
  alerts: number
  /** How many came inside a learned night. */
  asleep: number
  /** How many the rules would have kept back, or did. */
  held: number
  byCategory: Record<AttentionCategory, { alerts: number; held: number }>
  /** Of the alerts one can answer, how many were answered within ten minutes. */
  answerable: number
  answeredSoon: number
}

export type AttentionReplayInput = {
  alerts: readonly PastAlert[]
  since: number
  until: number
  timeZone: string
  settings: AttentionSettings
  /** What was known of the owner's rhythm at a moment: today's profile, or one from before it. */
  profileAt: (at: number) => RhythmProfile | null
  /** When the owner was active, oldest first, for alerts that say nothing about presence. */
  active?: readonly number[]
}

/** Whether the owner did anything shortly before `at`. */
function activeBefore(active: readonly number[], at: number): boolean {
  let low = 0
  let high = active.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (active[middle]! <= at) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  const last = active[low - 1]
  return last !== undefined && at - last <= PRESENT_MS
}

export function replayAttention(input: AttentionReplayInput): AttentionReplay {
  const { since, until, timeZone, settings, active = [] } = input
  const alerts = input.alerts.filter(({ at }) => at >= since && at < until)
  const result: AttentionReplay = {
    days: Math.max(1, Math.round((until - since) / DAY_MS)),
    alerts: alerts.length,
    asleep: 0,
    held: 0,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one entry is made for every category in the list its type is drawn from.
    byCategory: Object.fromEntries(
      ATTENTION_CATEGORIES.map((category) => [category, { alerts: 0, held: 0 }])
    ) as AttentionReplay['byCategory'],
    answerable: 0,
    answeredSoon: 0
  }
  // A Do Not Disturb set now says nothing about alerts of the past.
  const rules: AttentionSettings = { ...settings, doNotDisturbUntil: null }
  for (const alert of alerts) {
    const profile = input.profileAt(alert.at)
    const own = result.byCategory[alert.category]
    own.alerts++
    if (learnedSleepAt(profile, alert.at, timeZone)) {
      result.asleep++
    }
    const decision = routeAttention(alert, {
      now: alert.at,
      timeZone,
      profile,
      settings: rules,
      desktopAway: alert.away ?? !activeBefore(active, alert.at)
    })
    if (alert.held || decision.hold) {
      own.held++
      result.held++
    }
    if (alert.answeredAt !== undefined) {
      result.answerable++
      if (alert.answeredAt !== null && alert.answeredAt - alert.at <= SOON_MS) {
        result.answeredSoon++
      }
    }
  }
  return result
}
