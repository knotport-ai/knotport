// Read and kept only so that an older version sharing the profile finds the height it saved.
const SIDEBAR_BOTS_MIN_HEIGHT = 105
const SIDEBAR_BOTS_MAX_STORED_HEIGHT = 4000

/** A saved Bots section height in px, or null for the default. */
export function normalizeSidebarBotsHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  return Math.min(
    SIDEBAR_BOTS_MAX_STORED_HEIGHT,
    Math.max(SIDEBAR_BOTS_MIN_HEIGHT, Math.round(value))
  )
}
