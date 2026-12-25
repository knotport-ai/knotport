// What the functions of an expression share: reading their arguments, and one order over values
// that every platform can follow exactly.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiList,
  isKpUiRecord,
  isKpUiSafeKey,
  type KpUiRecord,
  type KpUiValue
} from './kp-ui-expression'

export type KpUiFunction = (args: readonly KpUiValue[]) => KpUiValue

export function isKpUiNumber(value: KpUiValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** An own, readable entry; everything inherited is null. */
export function readKpUiKey(record: KpUiRecord, key: string): KpUiValue {
  return isKpUiSafeKey(key) && Object.hasOwn(record, key) ? (record[key] ?? null) : null
}

/** A number that went past what a double holds reads as no value. */
export function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null
}

/** The list an argument holds, at most as long as a list may be. */
export function listOf(value: KpUiValue | undefined): readonly KpUiValue[] {
  return value !== undefined && isKpUiList(value) ? value.slice(0, KP_UI_LIMITS.arrayItems) : []
}

/** A whole count from an argument, within `low` and `high`; `fallback` when it is no number. */
export function wholeOf(
  value: KpUiValue | undefined,
  low: number,
  high: number,
  fallback: number
): number {
  return isKpUiNumber(value) ? Math.min(high, Math.max(low, Math.trunc(value))) : fallback
}

/**
 * What a key picks out of an item: a field of a record by name, an entry of a row by position, or
 * the item itself when no key is given.
 */
export function pickKpUiField(item: KpUiValue, key: KpUiValue | undefined): KpUiValue {
  if (key === undefined || key === null) {
    return item
  }
  if (isKpUiList(item)) {
    return isKpUiNumber(key) ? (item[Math.trunc(key)] ?? null) : null
  }
  return isKpUiRecord(item) && typeof key === 'string' ? readKpUiKey(item, key) : null
}

/** Records with the same entries, written in any order, print the same. */
export function canonicalKpUiText(value: KpUiValue): string {
  if (isKpUiList(value)) {
    return `[${value.map(canonicalKpUiText).join(',')}]`
  }
  if (isKpUiRecord(value)) {
    const keys = Object.keys(value).filter(isKpUiSafeKey).toSorted()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalKpUiText(value[key] ?? null)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function rank(value: KpUiValue): number {
  if (value === null) {
    return 0
  }
  if (typeof value === 'boolean') {
    return 1
  }
  if (typeof value === 'number') {
    return 2
  }
  if (typeof value === 'string') {
    return 3
  }
  return isKpUiList(value) ? 4 : 5
}

/**
 * One order over every value: null, then false and true, then numbers, then text by UTF-16 code
 * units, then lists and records, which keep their places among themselves.
 */
export function compareKpUiValues(a: KpUiValue, b: KpUiValue): number {
  const byRank = rank(a) - rank(b)
  if (byRank !== 0) {
    return byRank
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b)
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a < b ? -1 : Number(a > b)
  }
  return 0
}

/** Whether an item is the one `key` names: by its `id`, or by being equal to it. */
export function isKpUiItemNamed(item: KpUiValue, key: KpUiValue): boolean {
  if (isKpUiRecord(item) && Object.hasOwn(item, 'id')) {
    return item.id === key
  }
  return item === key
}

/** Half away from zero at `digits` decimals, so 2.675 and -2.675 round the same way everywhere. */
export function roundKpUiHalfAway(value: number, digits: number): number {
  const scale = 10 ** digits
  const scaled = Math.abs(value) * scale
  // Ten bits of slack absorb the error of the multiplication itself, as 1.005 * 100 = 100.49999.
  const rounded = Math.floor(scaled + 0.5 + scaled * Number.EPSILON * 4)
  return Math.sign(value) * (rounded / scale)
}
