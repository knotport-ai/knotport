// Read and kept only so that an older version sharing the profile finds the heights it saved.
const SIDEBAR_SECTION_MIN_HEIGHT = 96
const SIDEBAR_SECTION_MAX_STORED_HEIGHT = 4000

/** A saved sidebar section height in px, or null for the default. */
export function normalizeSidebarSectionHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  return Math.min(
    SIDEBAR_SECTION_MAX_STORED_HEIGHT,
    Math.max(SIDEBAR_SECTION_MIN_HEIGHT, Math.round(value))
  )
}
