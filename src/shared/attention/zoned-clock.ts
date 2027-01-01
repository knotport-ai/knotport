// Wall-clock reading in a named time zone. Never the process's own zone, so a rhythm reads the same on
// a laptop and on a host whose clock is UTC.
const MINUTE_MS = 60_000
export const DAY_MINUTES = 24 * 60

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric'
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

/** How many minutes the zone's clock is ahead of UTC at `at`. */
export function zoneOffsetMinutes(timeZone: string, at: number): number {
  const read = { year: 0, month: 1, day: 1, hour: 0, minute: 0 }
  for (const { type, value } of formatterOf(timeZone).formatToParts(at)) {
    if (type in read) {
      Object.assign(read, { [type]: Number(value) })
    }
  }
  const clock = Date.UTC(read.year, read.month - 1, read.day, read.hour, read.minute)
  return Math.round((clock - Math.floor(at / MINUTE_MS) * MINUTE_MS) / MINUTE_MS)
}

/** This computer's zone. One it can't name leaves UTC, which reads the same hours every day as well. */
export function computerTimeZone(): string {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  try {
    formatterOf(timeZone)
    return timeZone
  } catch {
    return 'UTC'
  }
}

/** Minutes on the local calendar since its own first of January 1970. */
export function localMinutes(at: number, offsetMinutes: number): number {
  return Math.floor(at / MINUTE_MS) + offsetMinutes
}

/** When the zone's clock shows this local minute. One it shows twice, as clocks go back, is the `turn`
 *  asked for; one it skips, as they go forward, is the moment it skips it. */
export function instantOf(
  minutes: number,
  timeZone: string,
  turn: 'first' | 'last' = 'first'
): number {
  // Read a day away on either side, so whatever change lies near it is between the two.
  const before = zoneOffsetMinutes(timeZone, (minutes - DAY_MINUTES) * MINUTE_MS)
  const after = zoneOffsetMinutes(timeZone, (minutes + DAY_MINUTES) * MINUTE_MS)
  const shown = [before, after].filter(
    (offset) => zoneOffsetMinutes(timeZone, (minutes - offset) * MINUTE_MS) === offset
  )
  if (shown.length > 0) {
    // The greater offset came first: its clock was ahead until it went back.
    const offset = turn === 'first' ? Math.max(...shown) : Math.min(...shown)
    return (minutes - offset) * MINUTE_MS
  }
  let [last, first] = [minutes - after, minutes - before]
  while (first - last > 1) {
    const middle = Math.floor((first + last) / 2)
    if (zoneOffsetMinutes(timeZone, middle * MINUTE_MS) === before) {
      last = middle
    } else {
      first = middle
    }
  }
  return first * MINUTE_MS
}

/** Which local day a local minute falls on, counted from the same first of January. */
export function localDayOf(minutes: number): number {
  return Math.floor(minutes / DAY_MINUTES)
}

export type DayKind = 'weekday' | 'weekend'

/** The first of January 1970 was a Thursday. */
export function dayKindOf(day: number): DayKind {
  const weekday = (((day + 4) % 7) + 7) % 7
  return weekday === 0 || weekday === 6 ? 'weekend' : 'weekday'
}
