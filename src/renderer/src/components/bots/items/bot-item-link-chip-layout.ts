// Pure single-row fit calculation and natural-width measurement for BotItemLinkChips.
// Keeps linked-resource pills on one horizontal row, reserving exact right-side space for "+N"
// whenever 1 or more links overflow, and lets only the last visible chip truncate cleanly.

export const DEFAULT_LINK_CHIP_GAP_PX = 4
export const DEFAULT_OVERFLOW_PILL_WIDTH_PX = 36
export const MIN_TRUNCATED_CHIP_WIDTH_PX = 116
export const MIN_FIRST_CHIP_WIDTH_PX = 48

const SUBPIXEL_EPSILON_PX = 0.5

export type LinkChipLayoutInput = {
  /** Available width of the outer single-row container, in CSS px. */
  containerWidth: number
  /** Natural (unshrunk) width of each rendered chip, in display order. */
  chipWidths: readonly number[]
  /** Total number of link rows on the item (may exceed chipWidths.length when paginated). */
  totalCount: number
  /** Measured width of the "+N" overflow pill, in CSS px. */
  overflowPillWidth: number
  /** Horizontal gap between chips (and before "+N"), in CSS px. */
  gap: number
  /** Minimum width required to render a truncated trailing chip legibly. */
  minTruncatedChipWidth?: number
}

export type LinkChipLayoutResult = {
  /** Number of chips from the start to render visibly on the single row. */
  shown: number
  /** Number of hidden links represented by the "+N" pill (0 hides the pill). */
  overflowCount: number
  /** Whether the last visible chip may shrink and truncate with ellipsis. */
  truncateLast: boolean
}

export function computeVisibleLinkChipLayout({
  containerWidth,
  chipWidths,
  totalCount,
  overflowPillWidth,
  gap,
  minTruncatedChipWidth = MIN_TRUNCATED_CHIP_WIDTH_PX
}: LinkChipLayoutInput): LinkChipLayoutResult {
  const renderedCount = chipWidths.length
  if (renderedCount === 0 || totalCount <= 0) {
    return { shown: 0, overflowCount: 0, truncateLast: false }
  }
  // Unmeasured or hidden container (e.g., off-screen or non-layout test DOM): keep rendered chips accessible.
  if (containerWidth <= 0) {
    return {
      shown: renderedCount,
      overflowCount: Math.max(0, totalCount - renderedCount),
      truncateLast: false
    }
  }

  // Pass 1: check whether every link fits on the single row without needing a "+N" pill.
  if (totalCount <= renderedCount) {
    if (renderedCount === 1) {
      return {
        shown: 1,
        overflowCount: 0,
        truncateLast: chipWidths[0] > containerWidth + SUBPIXEL_EPSILON_PX
      }
    }
    let prefixWidth = 0
    for (let i = 0; i < renderedCount - 1; i++) {
      prefixWidth += chipWidths[i] + gap
    }
    const lastWidth = chipWidths[renderedCount - 1]
    if (prefixWidth + lastWidth <= containerWidth + SUBPIXEL_EPSILON_PX) {
      return { shown: renderedCount, overflowCount: 0, truncateLast: false }
    }
    // If all preceding chips fit wholly and the sole remaining chip still has legible truncation width,
    // keep all links visible on the row rather than spawning "+1".
    const remainingForLast = containerWidth - prefixWidth
    if (remainingForLast >= minTruncatedChipWidth) {
      return { shown: renderedCount, overflowCount: 0, truncateLast: true }
    }
  }

  // Pass 2: at least one link overflows; reserve exact space for the right-side "+N" pill + gap.
  const available = Math.max(0, containerWidth - overflowPillWidth - gap)
  let used = 0
  let shown = 0

  for (let i = 0; i < renderedCount; i++) {
    const width = chipWidths[i]
    const nextUsed = i === 0 ? width : used + gap + width
    if (nextUsed <= available + SUBPIXEL_EPSILON_PX) {
      used = nextUsed
      shown = i + 1
      continue
    }

    const remaining = i === 0 ? available : available - used - gap
    if (shown === 0) {
      if (available >= MIN_FIRST_CHIP_WIDTH_PX) {
        return {
          shown: 1,
          overflowCount: Math.max(0, totalCount - 1),
          truncateLast: true
        }
      }
      return { shown: 0, overflowCount: totalCount, truncateLast: false }
    }

    // Allow this chip to sit as a cleanly truncated trailing chip only when it has enough room
    // and at least one link still remains behind "+N".
    if (i + 1 < totalCount && remaining >= minTruncatedChipWidth) {
      return {
        shown: i + 1,
        overflowCount: totalCount - (i + 1),
        truncateLast: true
      }
    }

    return {
      shown,
      overflowCount: Math.max(0, totalCount - shown),
      truncateLast: false
    }
  }

  return {
    shown: renderedCount,
    overflowCount: Math.max(0, totalCount - renderedCount),
    truncateLast: false
  }
}

/** Measure a chip list item's natural (unshrunk) width, recovering width lost while truncated. */
export function measureNaturalChipWidth(item: HTMLElement): number {
  const rendered = item.getBoundingClientRect().width
  let hiddenTextWidth = 0
  for (const el of item.querySelectorAll<HTMLElement>('.truncate')) {
    const overflow = el.scrollWidth - el.clientWidth
    // Ignore 1px subpixel rounding jitter in Chromium text layout.
    if (overflow > 1) {
      hiddenTextWidth += overflow
    }
  }
  if (hiddenTextWidth <= 0) {
    return rendered
  }
  const chip = item.firstElementChild
  const maxWidthValue = chip instanceof HTMLElement ? getComputedStyle(chip).maxWidth : ''
  const maxWidth = maxWidthValue.endsWith('px')
    ? Number.parseFloat(maxWidthValue)
    : Number.POSITIVE_INFINITY
  return Math.min(rendered + hiddenTextWidth, maxWidth)
}

/** Read a flex container's horizontal gap in CSS px, falling back to gap-1 (4px). */
export function readFlexGapPx(element: HTMLElement): number {
  const raw = getComputedStyle(element).columnGap
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_LINK_CHIP_GAP_PX
}
