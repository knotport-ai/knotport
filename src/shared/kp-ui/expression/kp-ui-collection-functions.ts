// Functions that change a list without changing it: each returns a new list, so a `set` can keep
// what it returns as the new state of a cell.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { isKpUiList, isKpUiRecord, isKpUiSafeKey, type KpUiValue } from './kp-ui-expression'
import {
  canonicalKpUiText,
  compareKpUiValues,
  finiteOrNull,
  isKpUiItemNamed,
  isKpUiNumber,
  listOf,
  pickKpUiField,
  wholeOf,
  type KpUiFunction
} from './kp-ui-function-values'

const MOST = KP_UI_LIMITS.arrayItems

/** The positions `key` names: items with that `id` or value, or else the position it is. */
function positionsNamed(items: readonly KpUiValue[], key: KpUiValue): Set<number> {
  const named = new Set(items.flatMap((item, index) => (isKpUiItemNamed(item, key) ? [index] : [])))
  if (named.size === 0 && isKpUiNumber(key) && Number.isInteger(key) && key >= 0) {
    return key < items.length ? new Set([key]) : named
  }
  return named
}

/** A record with `patch` written over it. Only own, safe keys are copied. */
function patched(item: KpUiValue, patch: KpUiValue): KpUiValue {
  if (!isKpUiRecord(patch)) {
    return patch
  }
  const base = isKpUiRecord(item) ? item : {}
  const entries = [...Object.entries(base), ...Object.entries(patch)].filter(([key]) =>
    isKpUiSafeKey(key)
  )
  return Object.fromEntries(entries)
}

const append: KpUiFunction = ([list, item = null]) => {
  const items = listOf(list)
  return items.length < MOST ? [...items, item] : items
}

const remove: KpUiFunction = ([list, key = null]) => {
  const items = listOf(list)
  const named = positionsNamed(items, key)
  return items.filter((_, index) => !named.has(index))
}

const update: KpUiFunction = ([list, key = null, patch = null]) => {
  const items = listOf(list)
  const named = positionsNamed(items, key)
  return items.map((item, index) => (named.has(index) ? patched(item, patch) : item))
}

/** Stable: items that compare equal keep their order, in either direction. */
const sort: KpUiFunction = ([list, key, order]) => {
  const direction = order === 'desc' ? -1 : 1
  return listOf(list)
    .map((item, index) => ({ item, index, value: pickKpUiField(item, key) }))
    .toSorted((a, b) => direction * compareKpUiValues(a.value, b.value) || a.index - b.index)
    .map(({ item }) => item)
}

const unique: KpUiFunction = ([list, key]) =>
  uniqueKpUiItems(listOf(list), (item) => pickKpUiField(item, key))

const reverse: KpUiFunction = ([list]) =>
  list !== undefined && isKpUiList(list) ? listOf(list).toReversed() : null

/** Positions count from the end when negative, as `slice(list, -3)` takes the last three. */
const slice: KpUiFunction = ([list, start, end]) => {
  if (typeof list !== 'string' && (list === undefined || !isKpUiList(list))) {
    return null
  }
  const from = wholeOf(start, -1e9, 1e9, 0)
  const to = isKpUiNumber(end) ? wholeOf(end, -1e9, 1e9, 0) : undefined
  return typeof list === 'string'
    ? list.slice(from, to).slice(0, KP_UI_LIMITS.stringChars)
    : listOf(list).slice(from, to)
}

const chunk: KpUiFunction = ([list, size]) => {
  const items = listOf(list)
  const width = wholeOf(size, 1, MOST, 1)
  return Array.from({ length: Math.ceil(items.length / width) }, (_, index) =>
    items.slice(index * width, index * width + width)
  )
}

/** `[{ key, count, items }]`, in the order each key is first met. */
export function groupKpUiItems(
  items: readonly KpUiValue[],
  read: (item: KpUiValue, index: number) => KpUiValue
): KpUiValue[] {
  const groups = new Map<string, { key: KpUiValue; items: KpUiValue[] }>()
  items.forEach((item, index) => {
    const key = read(item, index)
    const text = canonicalKpUiText(key)
    const group = groups.get(text) ?? { key, items: [] }
    group.items.push(item)
    groups.set(text, group)
  })
  return [...groups.values()].map(({ key, items: members }) => ({
    key,
    count: members.length,
    items: members
  }))
}

const groupBy: KpUiFunction = ([list, key]) =>
  groupKpUiItems(listOf(list), (item) => pickKpUiField(item, key))

/** The `n` items with the largest values, largest first; ties keep their order. */
const top: KpUiFunction = ([list, count, key]) => {
  const wanted = wholeOf(count, 0, MOST, 3)
  return listOf(list)
    .map((item, index) => ({ item, index, value: pickKpUiField(item, key) }))
    .filter((entry): entry is typeof entry & { value: number } => isKpUiNumber(entry.value))
    .toSorted((a, b) => b.value - a.value || a.index - b.index)
    .slice(0, wanted)
    .map(({ item }) => item)
}

/** Values of each item; an item without a number reads as no value. */
function numbersOf(list: KpUiValue | undefined, key: KpUiValue | undefined): (number | null)[] {
  return listOf(list).map((item) => {
    const value = pickKpUiField(item, key)
    return isKpUiNumber(value) ? value : null
  })
}

/** Running totals; an item without a number adds nothing. */
const cumulative: KpUiFunction = ([list, key]) => {
  let total = 0
  return numbersOf(list, key).map((value) => {
    total += value ?? 0
    return finiteOrNull(total)
  })
}

/** The mean of each item and the `window - 1` before it; the first few average what there is. */
const movingAvg: KpUiFunction = ([list, size, key]) => {
  const values = numbersOf(list, key)
  const width = wholeOf(size, 1, MOST, 3)
  return values.map((_, index) => {
    const present = values
      .slice(Math.max(0, index - width + 1), index + 1)
      .filter((value): value is number => value !== null)
    const total = present.reduce((sum, value) => sum + value, 0)
    return present.length > 0 ? finiteOrNull(total / present.length) : null
  })
}

export const KP_UI_COLLECTION_FUNCTIONS: readonly (readonly [string, KpUiFunction])[] = [
  ['append', append],
  ['remove', remove],
  ['update', update],
  ['sort', sort],
  ['unique', unique],
  ['reverse', reverse],
  ['slice', slice],
  ['chunk', chunk],
  ['groupBy', groupBy],
  ['top', top],
  ['cumulative', cumulative],
  ['movingAvg', movingAvg]
]

/** `unique(list, x => …)` keeps the first item of each value the function gives. */
export function uniqueKpUiItems(
  items: readonly KpUiValue[],
  read: (item: KpUiValue, index: number) => KpUiValue
): KpUiValue[] {
  const keys = items.map(read)
  const seen = new Set<string>()
  return items.filter((_, index) => {
    const text = canonicalKpUiText(keys[index] ?? null)
    const fresh = !seen.has(text)
    seen.add(text)
    return fresh
  })
}
