// The owner's rhythm from when they were active: pure, with the clock and the zone handed in, so the
// host, the replay over past alerts and the tests all work it out the same way.
import { rhythmCurves } from './rhythm-curves'
import { readNights, sleepWindowOf } from './rhythm-nights'
import {
  isColdStart,
  RHYTHM_LIMITS,
  type RhythmConfidence,
  type RhythmMoment,
  type RhythmProfile,
  type RhythmSignals,
  type SleepReading,
  type SleepWindow
} from './rhythm-profile'
import {
  DAY_MINUTES,
  dayKindOf,
  instantOf,
  localDayOf,
  localMinutes,
  zoneOffsetMinutes,
  type DayKind
} from './zoned-clock'

/** A wider scatter than this between nights is no habit to act on. */
const STEADY_SPREAD = 90
/** Longer than anyone sleeps: that is time away from Knotport, not a night. */
const LONGEST_SLEEP = 11 * 60
const SHORTEST_SLEEP = 4 * 60
const FEWEST_NIGHTS = 3
const CONFIDENT_NIGHTS: Record<DayKind, number> = { weekday: 10, weekend: 4 }

function confidenceOf(
  kind: DayKind,
  window: SleepWindow | null,
  activeDays: number,
  zoneShifted: boolean
): RhythmConfidence {
  if (!window || window.nights < FEWEST_NIGHTS || isColdStart({ activeDays })) {
    return 'none'
  }
  const length = window.to - window.from
  const steady =
    activeDays > RHYTHM_LIMITS.confidentDays &&
    window.nights >= CONFIDENT_NIGHTS[kind] &&
    window.spread <= STEADY_SPREAD &&
    length >= SHORTEST_SLEEP &&
    length <= LONGEST_SLEEP
  // Someone who just changed zones may still live by the old clock, so theirs is only half believed.
  return steady && !zoneShifted ? 'high' : 'low'
}

/** Whether the days since the clock moved are too few to trust the habit in the new zone. */
function shiftedLately(active: readonly RhythmMoment[], zoneChangedAt: number | null): boolean {
  if (zoneChangedAt === null) {
    return false
  }
  const since = active
    .filter(({ at }) => at >= zoneChangedAt)
    .map(({ at, offset }) => localDayOf(localMinutes(at, offset)))
  return new Set(since).size < RHYTHM_LIMITS.coldStartDays
}

export function computeRhythmProfile(input: {
  signals: RhythmSignals
  timeZone: string
  now: number
  /** When this computer's clock last moved to a zone with another offset. */
  zoneChangedAt?: number | null
}): RhythmProfile {
  const { signals, timeZone, now } = input
  const { nights, days: activeDays } = readNights(signals.active)
  const zoneShifted = shiftedLately(signals.active, input.zoneChangedAt ?? null)
  const reading = (kind: DayKind): SleepReading => {
    const window = sleepWindowOf(nights, kind)
    return { window, confidence: confidenceOf(kind, window, activeDays, zoneShifted) }
  }
  return {
    computedAt: now,
    timeZone,
    activeDays,
    sleep: { weekday: reading('weekday'), weekend: reading('weekend') },
    ...rhythmCurves(signals),
    zoneShifted
  }
}

/** The learned night `at` falls in and when it ends, in the zone the computer is in now. */
export function learnedSleepAt(
  profile: RhythmProfile | null,
  at: number,
  timeZone: string
): { confidence: Exclude<RhythmConfidence, 'none'>; until: number } | null {
  if (!profile) {
    return null
  }
  const today = localDayOf(localMinutes(at, zoneOffsetMinutes(timeZone, at)))
  for (const morning of [today, today + 1]) {
    const { window, confidence } = profile.sleep[dayKindOf(morning)]
    if (!window || confidence === 'none') {
      continue
    }
    // Clocks that change during the night still end it at the same time on the wall.
    const from = instantOf(morning * DAY_MINUTES + window.from, timeZone, 'first')
    const until = instantOf(morning * DAY_MINUTES + window.to, timeZone, 'last')
    if (at >= from && at < until) {
      return { confidence, until }
    }
  }
  return null
}
