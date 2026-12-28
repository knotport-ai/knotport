// What each Settings list looked like last time, so the next first load holds the same places.

const COUNTS_KEY = 'knotport.settings.rowCounts'
const SHAPES_KEY = 'knotport.settings.rowShapes'
// A list this long scrolls or is cut anyway; more placeholders only add work.
const MAX_REMEMBERED_ROWS = 12
const MAX_REMEMBERED_SHAPES = 100

function readLists(storageKey: string): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    return typeof stored === 'object' && stored !== null ? { ...stored } : {}
  } catch {
    return {}
  }
}

function writeList(storageKey: string, list: string, value: number | number[]): void {
  const lists = readLists(storageKey)
  if (JSON.stringify(lists[list]) === JSON.stringify(value)) {
    return
  }
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ ...lists, [list]: value }))
  } catch {
    // Without storage the default count is used.
  }
}

export function rememberedRowCount(list: string): number | null {
  const count = readLists(COUNTS_KEY)[list]
  return typeof count === 'number' && Number.isInteger(count) && count >= 0
    ? Math.min(count, MAX_REMEMBERED_ROWS)
    : null
}

export function rememberRowCount(list: string, count: number): void {
  writeList(COUNTS_KEY, list, count)
}

/** One number per row, in order; what it says is up to the list. */
export function rememberedRowShapes(list: string): number[] | null {
  const shapes = readLists(SHAPES_KEY)[list]
  return Array.isArray(shapes) && shapes.every((shape) => Number.isFinite(shape)) ? shapes : null
}

export function rememberRowShapes(list: string, shapes: readonly number[]): void {
  writeList(SHAPES_KEY, list, shapes.slice(0, MAX_REMEMBERED_SHAPES))
}
