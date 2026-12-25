// Summaries of a list of numbers or dated rows. Each is defined step by step, in the order its sums
// are added, so every platform that follows it prints the same digits.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { readKpUiDay } from './kp-ui-date-format'
import { isKpUiList, type KpUiValue } from './kp-ui-expression'
import {
  finiteOrNull,
  isKpUiNumber,
  listOf,
  pickKpUiField,
  type KpUiFunction
} from './kp-ui-function-values'

const DAY = 86_400_000
const UNITS = ['day', 'week', 'month', 'year'] as const
type Unit = (typeof UNITS)[number]

/** Where the bucket of a day starts, in days since 1970. Weeks start on Monday. */
function startOf(day: number, unit: Unit): number {
  if (unit === 'day') {
    return day
  }
  if (unit === 'week') {
    // 1970-01-01 was a Thursday, three days after a Monday.
    return day - ((((day + 3) % 7) + 7) % 7)
  }
  const date = new Date(day * DAY)
  const month = unit === 'month' ? date.getUTCMonth() : 0
  return Date.UTC(date.getUTCFullYear(), month, 1) / DAY
}

function nextStart(start: number, unit: Unit): number {
  if (unit === 'day' || unit === 'week') {
    return start + (unit === 'day' ? 1 : 7)
  }
  const date = new Date(start * DAY)
  return unit === 'month'
    ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY
    : Date.UTC(date.getUTCFullYear() + 1, 0, 1) / DAY
}

function keyOf(start: number, unit: Unit): string {
  const text = new Date(start * DAY).toISOString()
  return text.slice(0, unit === 'year' ? 4 : unit === 'month' ? 7 : 10)
}

/**
 * Rows counted per day, week, month or year of a date field, oldest first. Every bucket between the
 * first and the last is there, empty ones with a count of 0, so a chart of them keeps its gaps.
 */
const bucket: KpUiFunction = ([list, dateKey, unitName, valueKey]) => {
  const unit = UNITS.find((name) => name === unitName) ?? 'day'
  const sums = valueKey !== undefined && valueKey !== null
  const held = new Map<number, KpUiValue[]>()
  for (const item of listOf(list)) {
    const date = pickKpUiField(item, dateKey)
    const day = typeof date === 'string' ? readKpUiDay(date) : null
    if (day !== null && Number.isFinite(day)) {
      const start = startOf(day, unit)
      const items = held.get(start) ?? []
      items.push(item)
      held.set(start, items)
    }
  }
  if (held.size === 0) {
    return []
  }
  const starts = [...held.keys()]
  const last = Math.max(...starts)
  const buckets: KpUiValue[] = []
  for (
    let start = Math.min(...starts);
    start <= last && buckets.length < KP_UI_LIMITS.arrayItems;
    start = nextStart(start, unit)
  ) {
    const items = held.get(start) ?? []
    const total = items.reduce<number>((sum, item) => {
      const value = pickKpUiField(item, valueKey)
      return sum + (isKpUiNumber(value) ? value : 0)
    }, 0)
    buckets.push({
      key: keyOf(start, unit),
      count: items.length,
      ...(sums ? { sum: finiteOrNull(total) } : {}),
      items
    })
  }
  return buckets
}

/** The value at fraction `p` of the sorted values, between the two nearest ranks. */
function percentile(sorted: readonly number[], p: number): number {
  const rank = p * (sorted.length - 1)
  const low = Math.floor(rank)
  const lower = sorted[low] ?? 0
  const upper = sorted[Math.min(sorted.length - 1, low + 1)] ?? lower
  return lower + (upper - lower) * (rank - low)
}

const stats: KpUiFunction = ([list, key]) => {
  const values = listOf(list)
    .map((item) => pickKpUiField(item, key))
    .filter(isKpUiNumber)
  if (values.length === 0) {
    return {
      count: 0,
      sum: 0,
      mean: null,
      min: null,
      max: null,
      median: null,
      p90: null,
      p95: null
    }
  }
  const sum = values.reduce((total, value) => total + value, 0)
  const sorted = values.toSorted((a, b) => a - b)
  return {
    count: values.length,
    sum: finiteOrNull(sum),
    mean: finiteOrNull(sum / values.length),
    min: sorted[0] ?? null,
    max: sorted.at(-1) ?? null,
    median: finiteOrNull(percentile(sorted, 0.5)),
    p90: finiteOrNull(percentile(sorted, 0.9)),
    p95: finiteOrNull(percentile(sorted, 0.95))
  }
}

/**
 * How far a value moved: `{ delta, pct }`, with `pct` a fraction for `fmt(…, "pct")`. Given a list,
 * from its first number to its last.
 */
const change: KpUiFunction = ([from, to, key]) => {
  let before: KpUiValue = from ?? null
  let after: KpUiValue = to ?? null
  if (from !== undefined && isKpUiList(from)) {
    const values = listOf(from)
      .map((item) => pickKpUiField(item, to))
      .filter(isKpUiNumber)
    before = values[0] ?? null
    after = values.at(-1) ?? null
  } else if (key !== undefined) {
    before = pickKpUiField(before, key)
    after = pickKpUiField(after, key)
  }
  if (!isKpUiNumber(before) || !isKpUiNumber(after)) {
    return null
  }
  const delta = after - before
  return {
    delta: finiteOrNull(delta),
    pct: before === 0 ? null : finiteOrNull(delta / Math.abs(before))
  }
}

export const KP_UI_ANALYTICS_FUNCTIONS: readonly (readonly [string, KpUiFunction])[] = [
  ['bucket', bucket],
  ['stats', stats],
  ['change', change]
]
