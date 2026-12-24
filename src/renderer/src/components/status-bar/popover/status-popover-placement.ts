/** The least room a status bar or account popover leaves to the window's edges. */
export const STATUS_POPOVER_EDGE_GAP = 12

/** The strip's left edge: the 56px app rail plus the strip's 8px inset. */
export const STATUS_STRIP_LEFT = 64

/**
 * Where every popover opened from the status strip sits: 8px clear of the strip, in line with the sidebar's panel and
 * off the window's edges. The strip is taller than its buttons, hence the larger offset from the button itself.
 */
export const STATUS_POPOVER_PLACEMENT = {
  sideOffset: 18,
  collisionPadding: {
    top: STATUS_POPOVER_EDGE_GAP,
    right: STATUS_POPOVER_EDGE_GAP,
    // Submenus drilled in from a popover stay above the strip too.
    bottom: 32,
    left: STATUS_STRIP_LEFT
  }
} as const
