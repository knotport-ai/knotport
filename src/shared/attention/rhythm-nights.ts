// Nights read from when the owner was active: each from the last thing they did to the first thing the
// next day. A sleepless night, a holiday and a day barely used are no nights, so none of them move the
// window; medians keep one odd night from moving it either.
import type { RhythmMoment, SleepWindow } from './rhythm-profile'
import { RHYTHM_LIMITS } from './rhythm-profile'
import { DAY_MINUTES, dayKindOf, localDayOf, localMinutes, type DayKind } from './zoned-clock'

const BIN_MINUTES = 30
const BINS = DAY_MINUTES / BIN_MINUTES
/** How far around a time of day still counts towards how quiet it is. */
const QUIET_REACH_BINS = 12
const EVENING_MINUTES = 6 * 60
const SHORTEST_NIGHT = 3 * 60
const LONGEST_NIGHT = 16 * 60
/** Taken off each end, so the edge of the night is never held. */
const EDGE_MINUTES = 15

type Night = { morning: number; from: number; to: number; weight: number }

/** How much each active day still counts. Its age is in active days, not calendar days: time away
 *  wears nothing out, so what was learned before a holiday holds after it. */
function dayWeights(minutes: readonly number[]): Map<number, number> {
  const days = [...new Set(minutes.map(localDayOf))].toSorted((a, b) => b - a)
  return new Map(days.map((day, age) => [day, 0.5 ** (age / RHYTHM_LIMITS.halfLifeDays)]))
}

/** The minute of the day around which the owner is quietest, where one day ends and the next begins. */
function quietestMinute(minutes: readonly number[], weights: ReadonlyMap<number, number>): number {
  const seen = new Set<string>()
  const activity = Array.from({ length: BINS }, () => 0)
  for (const minute of minutes) {
    const day = localDayOf(minute)
    const bin = Math.floor((minute - day * DAY_MINUTES) / BIN_MINUTES)
    if (!seen.has(`${day}:${bin}`)) {
      seen.add(`${day}:${bin}`)
      activity[bin]! += weights.get(day) ?? 0
    }
  }
  const loudness = activity.map((_, center) =>
    activity.reduce((sum, amount, bin) => {
      const apart = Math.abs(bin - center)
      const distance = Math.min(apart, BINS - apart)
      return sum + amount * Math.max(0, 1 - distance / QUIET_REACH_BINS)
    }, 0)
  )
  return loudness.indexOf(Math.min(...loudness)) * BIN_MINUTES
}

export function readNights(active: readonly RhythmMoment[]): { nights: Night[]; days: number } {
  const minutes = active.map(({ at, offset }) => localMinutes(at, offset))
  if (minutes.length === 0) {
    return { nights: [], days: 0 }
  }
  const weights = dayWeights(minutes)
  const edge = quietestMinute(minutes, weights)
  const days = new Map<number, { first: number; last: number }>()
  for (const minute of minutes) {
    const day = localDayOf(minute - edge)
    const known = days.get(day)
    days.set(day, {
      first: Math.min(known?.first ?? minute, minute),
      last: Math.max(known?.last ?? minute, minute)
    })
  }
  const nights: Night[] = []
  for (const [day, { first }] of days) {
    const before = days.get(day - 1)
    if (!before) {
      continue
    }
    const length = first - before.last
    if (length < SHORTEST_NIGHT || length > LONGEST_NIGHT) {
      continue
    }
    // Someone quietest late in the evening wakes on the next calendar day.
    const morning = localDayOf(day * DAY_MINUTES + edge + EVENING_MINUTES)
    nights.push({
      morning,
      from: before.last - morning * DAY_MINUTES,
      to: first - morning * DAY_MINUTES,
      weight: weights.get(localDayOf(first)) ?? 0
    })
  }
  return { nights, days: days.size }
}

/** The value below which `share` of the weight lies. */
function weightedQuantile(
  values: readonly { value: number; weight: number }[],
  share: number
): number {
  const sorted = values.toSorted((a, b) => a.value - b.value)
  const total = sorted.reduce((sum, { weight }) => sum + weight, 0)
  let passed = 0
  for (const { value, weight } of sorted) {
    passed += weight
    if (passed >= total * share) {
      return value
    }
  }
  return sorted.at(-1)?.value ?? 0
}

export function sleepWindowOf(nights: readonly Night[], kind: DayKind): SleepWindow | null {
  const own = nights.filter(({ morning }) => dayKindOf(morning) === kind)
  if (own.length === 0) {
    return null
  }
  const starts = own.map(({ from, weight }) => ({ value: from, weight }))
  const ends = own.map(({ to, weight }) => ({ value: to, weight }))
  const spreadOf = (values: typeof starts): number =>
    weightedQuantile(values, 0.75) - weightedQuantile(values, 0.25)
  return {
    from: weightedQuantile(starts, 0.5) + EDGE_MINUTES,
    to: weightedQuantile(ends, 0.5) - EDGE_MINUTES,
    nights: own.length,
    spread: Math.max(spreadOf(starts), spreadOf(ends))
  }
}
