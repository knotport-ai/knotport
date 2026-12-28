// How many rows each Settings list had last time, so the next first load holds that many places.

const STORAGE_KEY = 'knotport.settings.rowCounts'
// A list this long scrolls or is cut anyway; more placeholders only add work.
const MAX_REMEMBERED_ROWS = 12

function readRowCounts(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
    return typeof stored === 'object' && stored !== null ? { ...stored } : {}
  } catch {
    return {}
  }
}

export function rememberedRowCount(list: string): number | null {
  const count = readRowCounts()[list]
  return typeof count === 'number' && Number.isInteger(count) && count >= 0
    ? Math.min(count, MAX_REMEMBERED_ROWS)
    : null
}

export function rememberRowCount(list: string, count: number): void {
  const counts = readRowCounts()
  if (counts[list] === count) {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...counts, [list]: count }))
  } catch {
    // Without storage the default count is used.
  }
}
