import { groupKpUiItems, uniqueKpUiItems } from './kp-ui-collection-functions'
import { isKpUiList, type KpUiValue } from './kp-ui-expression'
import { isKpUiNumber } from './kp-ui-function-values'

type Apply = (item: KpUiValue, index: number) => KpUiValue
type ListFunction = (list: readonly KpUiValue[], apply: Apply) => KpUiValue

function best(better: (value: number, than: number) => boolean): ListFunction {
  return (list, apply) =>
    list
      .map(apply)
      .filter(isKpUiNumber)
      .reduce<number | null>(
        (kept, value) => (kept === null || better(value, kept) ? value : kept),
        null
      )
}

function sum(list: readonly KpUiValue[], apply: Apply): number {
  return list
    .map(apply)
    .filter(isKpUiNumber)
    .reduce((total, value) => total + value, 0)
}

function sorted(list: readonly KpUiValue[], apply: Apply): KpUiValue {
  return list
    .map((item, index) => ({ item, key: apply(item, index) }))
    .toSorted((a, b) =>
      isKpUiNumber(a.key) && isKpUiNumber(b.key)
        ? a.key - b.key
        : String(a.key) < String(b.key)
          ? -1
          : Number(String(a.key) > String(b.key))
    )
    .map(({ item }) => item)
}

/** The functions that take `item => …`. A Map, so no inherited name resolves. */
const LIST_FUNCTIONS: ReadonlyMap<string, ListFunction> = new Map<string, ListFunction>([
  ['map', (list, apply) => list.map(apply)],
  [
    'flatMap',
    (list, apply) => list.map(apply).flatMap((item) => (isKpUiList(item) ? item : [item]))
  ],
  ['filter', (list, apply) => list.filter((item, index) => apply(item, index))],
  ['find', (list, apply) => list.find((item, index) => apply(item, index)) ?? null],
  ['findIndex', (list, apply) => list.findIndex((item, index) => apply(item, index))],
  ['some', (list, apply) => list.some((item, index) => apply(item, index))],
  ['any', (list, apply) => list.some((item, index) => apply(item, index))],
  ['every', (list, apply) => list.every((item, index) => apply(item, index))],
  ['all', (list, apply) => list.every((item, index) => apply(item, index))],
  ['count', (list, apply) => list.filter((item, index) => apply(item, index)).length],
  ['sum', sum],
  ['avg', (list, apply) => (list.length > 0 ? sum(list, apply) / list.length : null)],
  ['min', best((value, than) => value < than)],
  ['max', best((value, than) => value > than)],
  ['sort', sorted],
  ['groupBy', groupKpUiItems],
  ['unique', uniqueKpUiItems]
])

/** Every function that takes an `x => …` after its list. */
export const KP_UI_LIST_FUNCTION_NAMES: readonly string[] = [...LIST_FUNCTIONS.keys()]

export function isKpUiListFunction(name: string): boolean {
  return LIST_FUNCTIONS.has(name)
}

export function runKpUiListFunction(
  name: string,
  list: readonly KpUiValue[],
  apply: Apply
): KpUiValue {
  return LIST_FUNCTIONS.get(name)?.(list, apply) ?? null
}
