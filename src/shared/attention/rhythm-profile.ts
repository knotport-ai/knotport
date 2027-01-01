// What Knotport worked out about the owner's day. Only totals and clock times: no message, no name.
import type { DayKind } from './zoned-clock'

/** One thing the owner did, by time alone. `offset` is the zone's lead on UTC when it happened, so a
 *  later move to another zone leaves the clock they kept then as it was. */
export type RhythmMoment = { at: number; offset: number; count?: number }

export type RhythmSignals = {
  /** The owner did something: sent a message, answered, commented, used this computer. */
  active: readonly RhythmMoment[]
  /** They settled a question or a proposal. */
  decided: readonly RhythmMoment[]
  /** A question reached them, and those of them they answered within half an hour. */
  asked: readonly RhythmMoment[]
  answeredSoon: readonly RhythmMoment[]
}

/** Minutes from the midnight that starts the morning they wake; `from` is negative before it. */
export type SleepWindow = {
  from: number
  to: number
  /** How many nights it was read from, and how far those nights lie apart. */
  nights: number
  spread: number
}

/** none: not enough to say. low: may only end a wait sooner. high: may make an alert wait. */
export type RhythmConfidence = 'none' | 'low' | 'high'

export type SleepReading = { window: SleepWindow | null; confidence: RhythmConfidence }

/** Whole hours of the day, `to` not included; `seen` is what it was read from. */
export type HourSpan = { from: number; to: number; seen: number }

export type RhythmProfile = {
  computedAt: number
  timeZone: string
  /** Days the owner did anything here. */
  activeDays: number
  sleep: Record<DayKind, SleepReading>
  /** Shown only. Nothing is decided by these three yet. */
  focus: HourSpan | null
  batch: HourSpan | null
  responsive: HourSpan | null
  /** The computer moved to a zone with another clock, and the days since are still few. */
  zoneShifted: boolean
}

export const RHYTHM_LIMITS = {
  /** Under this many active days nothing learned is used at all. */
  coldStartDays: 7,
  /** Over this many, a steady window may make an alert wait. */
  confidentDays: 21,
  halfLifeDays: 14,
  windowDays: 90
} as const

/** Whether so little is known that everything stays as it was before anything was learned. */
export function isColdStart(profile: Pick<RhythmProfile, 'activeDays'> | null): boolean {
  return profile === null || profile.activeDays < RHYTHM_LIMITS.coldStartDays
}
