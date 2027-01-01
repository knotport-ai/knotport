// When the owner works without answering, clears decisions in one go, and answers fast. Read for show:
// nothing is decided by them yet.
import type { HourSpan, RhythmMoment, RhythmSignals } from './rhythm-profile'
import { DAY_MINUTES, localDayOf, localMinutes } from './zoned-clock'

const HOURS = 24
const BATCH_SPAN_MS = 20 * 60_000
const BATCH_DECISIONS = 3
/** Fewer than this in one hour of the day says nothing about it. */
const FEWEST_SEEN = 3
const FEWEST_BATCHES = 2
const OFTEN_ACTIVE = 0.4
const RARELY_ANSWERED = 1 / 3
const MOSTLY_ANSWERED = 2 / 3

const hourOf = ({ at, offset }: RhythmMoment): number => {
  const minutes = localMinutes(at, offset)
  return Math.floor((minutes - localDayOf(minutes) * DAY_MINUTES) / 60)
}

function countByHour(moments: readonly RhythmMoment[]): number[] {
  const hours = Array.from({ length: HOURS }, () => 0)
  for (const moment of moments) {
    hours[hourOf(moment)]! += moment.count ?? 1
  }
  return hours
}

/** The run of neighbouring hours that `fits`, with the most seen in it. */
function strongestSpan(
  seen: readonly number[],
  fits: (hour: number) => boolean,
  fewest: number
): HourSpan | null {
  const spans: HourSpan[] = []
  for (let hour = 0; hour < HOURS; hour++) {
    const last = spans.at(-1)
    if (!fits(hour)) {
      continue
    }
    if (last?.to === hour) {
      last.to = hour + 1
      last.seen += seen[hour]!
    } else {
      spans.push({ from: hour, to: hour + 1, seen: seen[hour]! })
    }
  }
  const [strongest] = spans.toSorted((a, b) => b.seen - a.seen)
  return strongest && strongest.seen >= fewest ? strongest : null
}

/** Each time the owner settled three things within twenty minutes, counted once. */
function batchStarts(decided: readonly RhythmMoment[]): RhythmMoment[] {
  const each = decided
    .flatMap((moment) => Array.from({ length: moment.count ?? 1 }, () => moment))
    .toSorted((a, b) => a.at - b.at)
  const starts: RhythmMoment[] = []
  for (let index = 0; index + BATCH_DECISIONS <= each.length; index++) {
    const start = each[index]!
    if (each[index + BATCH_DECISIONS - 1]!.at - start.at > BATCH_SPAN_MS) {
      continue
    }
    starts.push(start)
    while (index + 1 < each.length && each[index + 1]!.at - start.at <= BATCH_SPAN_MS) {
      index++
    }
  }
  return starts
}

export function rhythmCurves(
  signals: RhythmSignals
): Record<'focus' | 'batch' | 'responsive', HourSpan | null> {
  const asked = countByHour(signals.asked)
  const answered = countByHour(signals.answeredSoon)
  const answerRate = (hour: number): number => answered[hour]! / asked[hour]!
  const enoughAsked = (hour: number): boolean => asked[hour]! >= FEWEST_SEEN
  const daysOf = (moments: readonly RhythmMoment[]): number =>
    new Set(moments.map(({ at, offset }) => localDayOf(localMinutes(at, offset)))).size
  const activeDays = daysOf(signals.active)
  const activeAt = Array.from({ length: HOURS }, (_, hour) =>
    daysOf(signals.active.filter((moment) => hourOf(moment) === hour))
  )
  const batches = countByHour(batchStarts(signals.decided))
  return {
    focus: strongestSpan(
      asked,
      (hour) =>
        enoughAsked(hour) &&
        activeAt[hour]! >= activeDays * OFTEN_ACTIVE &&
        answerRate(hour) <= RARELY_ANSWERED,
      FEWEST_SEEN
    ),
    batch: strongestSpan(
      batches,
      (hour) => batches[hour]! >= Math.max(1, Math.max(...batches) / 2),
      FEWEST_BATCHES
    ),
    responsive: strongestSpan(
      asked,
      (hour) => enoughAsked(hour) && answerRate(hour) >= MOSTLY_ANSWERED,
      FEWEST_SEEN
    )
  }
}
