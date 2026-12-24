import { KP_UI_LIMITS } from '../kp-ui-limits'
import { formatKpUiDate } from './kp-ui-date-format'
import { formatKpUiNumber, KP_UI_NOTHING, printKpUiFixed } from './kp-ui-number-format'
import {
  isKpUiList,
  isKpUiRecord,
  isKpUiSafeKey,
  type KpUiRecord,
  type KpUiValue
} from './kp-ui-expression'

type KpUiFunction = (args: readonly KpUiValue[]) => KpUiValue

export function isKpUiNumber(value: KpUiValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** An own, readable entry; everything inherited is null. */
export function readKpUiKey(record: KpUiRecord, key: string): KpUiValue {
  return isKpUiSafeKey(key) && Object.hasOwn(record, key) ? (record[key] ?? null) : null
}

function numbers(args: readonly KpUiValue[]): number[] {
  const [first = null] = args
  return (args.length === 1 && isKpUiList(first) ? first : args).filter(isKpUiNumber)
}

function overNumbers(reduce: (values: readonly number[]) => number): KpUiFunction {
  return (args) => {
    const values = numbers(args)
    return values.length > 0 ? reduce(values) : null
  }
}

function onNumber(apply: (value: number) => number): KpUiFunction {
  return ([value]) => (isKpUiNumber(value) ? apply(value) : null)
}

function onText(apply: (value: string) => string): KpUiFunction {
  return ([value]) =>
    typeof value === 'string' ? apply(value).slice(0, KP_UI_LIMITS.stringChars) : null
}

const add = (total: number, value: number): number => total + value

/** `from` to `to`, both included; counts down when `to` is lower. */
const range: KpUiFunction = ([from, to, step]) => {
  if (!isKpUiNumber(from) || !isKpUiNumber(to)) {
    return null
  }
  const size = Math.abs(isKpUiNumber(step) && step !== 0 ? step : 1)
  const count = Math.floor(Math.abs(to - from) / size + 1e-9) + 1
  const by = to < from ? -size : size
  return Array.from({ length: Math.min(count, KP_UI_LIMITS.arrayItems) }, (_, i) => from + i * by)
}

function lengthOf(value: KpUiValue | undefined): number | null {
  return typeof value === 'string' || (value !== undefined && isKpUiList(value))
    ? value.length
    : null
}

function columnOf(row: KpUiValue, column: KpUiValue): KpUiValue {
  if (isKpUiList(row)) {
    return typeof column === 'number' ? (row[column] ?? null) : null
  }
  return isKpUiRecord(row) && typeof column === 'string' ? readKpUiKey(row, column) : null
}

/** Every function an expression can call. A Map, so no inherited name resolves. */
export const KP_UI_FUNCTIONS: ReadonlyMap<string, KpUiFunction> = new Map<string, KpUiFunction>([
  ['min', overNumbers((values) => Math.min(...values))],
  ['max', overNumbers((values) => Math.max(...values))],
  ['sum', (args) => numbers(args).reduce(add, 0)],
  ['avg', overNumbers((values) => values.reduce(add, 0) / values.length)],
  [
    'count',
    (args) => (args[0] !== undefined && isKpUiList(args[0]) ? args[0].length : args.length)
  ],
  ['len', ([value]) => lengthOf(value)],
  [
    'round',
    ([value, digits]) => {
      if (!isKpUiNumber(value)) {
        return null
      }
      const scale = 10 ** (isKpUiNumber(digits) ? Math.min(6, Math.max(0, Math.trunc(digits))) : 0)
      return Math.round(value * scale) / scale
    }
  ],
  ['floor', onNumber(Math.floor)],
  ['ceil', onNumber(Math.ceil)],
  ['abs', onNumber(Math.abs)],
  [
    'clamp',
    ([value, low, high]) =>
      isKpUiNumber(value) && isKpUiNumber(low) && isKpUiNumber(high)
        ? Math.min(high, Math.max(low, value))
        : null
  ],
  [
    'fmt',
    ([value, style]) =>
      isKpUiNumber(value)
        ? formatKpUiNumber(value, typeof style === 'string' ? style : undefined)
        : KP_UI_NOTHING
  ],
  ['sin', onNumber(Math.sin)],
  ['cos', onNumber(Math.cos)],
  ['tan', onNumber(Math.tan)],
  ['asin', onNumber(Math.asin)],
  ['acos', onNumber(Math.acos)],
  ['atan', onNumber(Math.atan)],
  ['sqrt', onNumber(Math.sqrt)],
  ['exp', onNumber(Math.exp)],
  ['ln', onNumber(Math.log)],
  ['log', onNumber(Math.log)],
  ['log10', onNumber(Math.log10)],
  ['sign', onNumber(Math.sign)],
  ['trunc', onNumber(Math.trunc)],
  ['atan2', ([y, x]) => (isKpUiNumber(y) && isKpUiNumber(x) ? Math.atan2(y, x) : null)],
  ['pow', ([base, power]) => (isKpUiNumber(base) && isKpUiNumber(power) ? base ** power : null)],
  ['range', range],
  ['fixed', ([value, digits]) => printKpUiFixed(value, digits, false)],
  ['num', ([value, digits]) => printKpUiFixed(value, digits, true)],
  [
    'date',
    ([start, days, pattern]) =>
      typeof start === 'string'
        ? formatKpUiDate(
            start,
            isKpUiNumber(days) ? days : 0,
            typeof pattern === 'string' ? pattern : undefined
          )
        : null
  ],
  [
    'has',
    ([value = null, part = null]) =>
      typeof value === 'string'
        ? typeof part === 'string' && value.includes(part)
        : isKpUiList(value) && value.includes(part)
  ],
  [
    'toggle',
    ([list = null, item = null]) => {
      const items = isKpUiList(list) ? list : []
      return items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item]
    }
  ],
  [
    'join',
    ([list = null, between]) =>
      isKpUiList(list)
        ? list
            .filter((item) => item !== null && typeof item !== 'object')
            .join(typeof between === 'string' ? between : ', ')
            .slice(0, KP_UI_LIMITS.stringChars)
        : null
  ],
  ['lower', onText((value) => value.toLowerCase())],
  ['upper', onText((value) => value.toUpperCase())],
  [
    'contains',
    ([value = null, part = null]) => {
      if (typeof value === 'string') {
        return typeof part === 'string' && value.toLowerCase().includes(part.toLowerCase())
      }
      return isKpUiList(value) && value.includes(part)
    }
  ],
  // One column of a set of rows: col(rows, 1) or col(rows, "price").
  [
    'col',
    ([rows = null, column = null]) =>
      isKpUiList(rows) ? rows.map((row) => columnOf(row, column)) : null
  ],
  // The rows whose column equals a value: where(rows, 0, "Team").
  [
    'where',
    ([rows = null, column = null, wanted = null]) =>
      isKpUiList(rows) ? rows.filter((row) => columnOf(row, column) === wanted) : null
  ],
  [
    'pick',
    ([record = null, key = null, fallback = null]) =>
      isKpUiRecord(record) && typeof key === 'string'
        ? (readKpUiKey(record, key) ?? fallback)
        : fallback
  ]
])
