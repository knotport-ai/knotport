/** Minimum height in px for an independently resized sidebar section (People or Groups). */
export const SIDEBAR_SECTION_MIN_HEIGHT = 80
/** Maximum share of the split container height a single resized section may claim. */
export const SIDEBAR_SECTION_MAX_RATIO = 0.7
/** Balanced default max-height share for People when no custom height is saved. */
export const SIDEBAR_PEOPLE_DEFAULT_MAX_RATIO = 0.34
/** Balanced default max-height share for Groups when no custom height is saved. */
export const SIDEBAR_GROUPS_DEFAULT_MAX_RATIO = 0.3
/** Minimum height reserved for the lower Bots pane. */
export const SIDEBAR_BOTS_PANE_MIN_HEIGHT = 88
const SIDEBAR_SECTION_MAX_STORED_HEIGHT = 4000

/** A saved sidebar section height in px, or null for the balanced auto-fit default. */
export function normalizeSidebarSectionHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  return Math.min(
    SIDEBAR_SECTION_MAX_STORED_HEIGHT,
    Math.max(SIDEBAR_SECTION_MIN_HEIGHT, Math.round(value))
  )
}

/** Min/max height bounds in px for one resized section (People or Groups) in the 3-pane split. */
export function computeSidebarSectionBounds({
  containerHeight,
  siblingHeight = 0,
  totalSplittersHeight = 0
}: {
  containerHeight: number
  siblingHeight?: number
  totalSplittersHeight?: number
}): { minHeight: number; maxHeight: number } {
  const minHeight = SIDEBAR_SECTION_MIN_HEIGHT
  if (!Number.isFinite(containerHeight) || containerHeight <= 0) {
    return { minHeight, maxHeight: SIDEBAR_SECTION_MAX_STORED_HEIGHT }
  }
  const ratioMax = Math.round(containerHeight * SIDEBAR_SECTION_MAX_RATIO)
  const remainingMax = Math.floor(
    containerHeight - totalSplittersHeight - siblingHeight - SIDEBAR_BOTS_PANE_MIN_HEIGHT
  )
  const maxHeight = Math.max(minHeight, Math.min(ratioMax, remainingMax))
  return { minHeight, maxHeight }
}

/** Clamps a candidate section height to [80px, min(70% of container, remaining above Bots min)]. */
export function clampSidebarSectionHeight(
  height: number,
  boundsInput: {
    containerHeight: number
    siblingHeight?: number
    totalSplittersHeight?: number
  }
): number {
  const { minHeight, maxHeight } = computeSidebarSectionBounds(boundsInput)
  return Math.min(maxHeight, Math.max(minHeight, Math.round(height)))
}
