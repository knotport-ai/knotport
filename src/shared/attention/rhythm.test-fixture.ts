import type { QuietHours } from './attention-router'
import { DAY_MINUTES, localMinutes, zoneOffsetMinutes } from './zoned-clock'
import type { RhythmMoment, RhythmSignals } from './rhythm-profile'

const MINUTE_MS = 60_000
export const DAY_MS = 24 * 60 * MINUTE_MS

/** A wall-clock time in a zone, such as `at('Asia/Tokyo', '2026-03-02', '23:40')`. */
export function at(timeZone: string, day: string, clock: string): number {
  const utc = Date.parse(`${day}T${clock}:00Z`)
  const first = utc - zoneOffsetMinutes(timeZone, utc) * MINUTE_MS
  // Read again at the moment found, for a day whose clock changes.
  return utc - zoneOffsetMinutes(timeZone, first) * MINUTE_MS
}

/** The calendar day `count` days after `day`. */
export function dayAfter(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10)
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

/** The rule every goal had before anything was learned: whether the clock on the wall is between the two. */
export function wallClockQuiet(quiet: QuietHours | null, time: number, timeZone: string): boolean {
  const minute = localMinutes(time, zoneOffsetMinutes(timeZone, time)) % DAY_MINUTES
  const [from, to] = quiet ? [minutesOf(quiet.from), minutesOf(quiet.to)] : [0, 0]
  return from <= to ? minute >= from && minute < to : minute >= from || minute < to
}

export const isWeekend = (day: string): boolean =>
  [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())

export function moment(timeZone: string, time: number): RhythmMoment {
  return { at: time, offset: zoneOffsetMinutes(timeZone, time) }
}

/** Someone who keeps the same hours: active every half hour from `wake` until `sleep`, which may run
 *  past midnight as `24:30`. `wobble` moves both ends of each day a little, the same way every run. */
export function steadyDays(input: {
  timeZone: string
  from: string
  days: number
  wake: string
  sleep: string
  wobble?: number
  skip?: (day: string, index: number) => boolean
}): RhythmMoment[] {
  const moments: RhythmMoment[] = []
  for (let index = 0; index < input.days; index++) {
    const day = dayAfter(input.from, index)
    if (input.skip?.(day, index)) {
      continue
    }
    const midnight = at(input.timeZone, day, '00:00')
    const drift = input.wobble ? (((index * 7) % 5) - 2) * (input.wobble / 2) : 0
    const first = minutesOf(input.wake) + drift
    const last = minutesOf(input.sleep) + drift
    for (let minute = first; minute < last; minute += 30) {
      moments.push(moment(input.timeZone, midnight + minute * MINUTE_MS))
    }
    moments.push(moment(input.timeZone, midnight + last * MINUTE_MS))
  }
  return moments
}

export const signalsOf = (
  active: readonly RhythmMoment[],
  rest: Partial<RhythmSignals> = {}
): RhythmSignals => ({ active, decided: [], asked: [], answeredSoon: [], ...rest })
