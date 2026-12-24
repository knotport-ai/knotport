/** The least room a status bar or account popover leaves to the window's edges. */
export const STATUS_POPOVER_EDGE_GAP = 12

/** The app rail's width, where the sidebar starts. */
const APP_RAIL_WIDTH = 56

const STATUS_POPOVER_COLLISION_PADDING = {
  top: STATUS_POPOVER_EDGE_GAP,
  right: STATUS_POPOVER_EDGE_GAP,
  // Submenus drilled in from a popover stay above the strip too.
  bottom: 32,
  // 12px inside the sidebar, in line with the rail's own popovers.
  left: APP_RAIL_WIDTH + STATUS_POPOVER_EDGE_GAP
} as const

/** Popovers of the small controls in the status strip. */
export const STATUS_POPOVER_PLACEMENT = {
  sideOffset: 16,
  collisionPadding: STATUS_POPOVER_COLLISION_PADDING
} as const

/** The control center, every panel it opens and the account menu share one place: 12px right of the rail, their last
 *  row level with the button that opened them. */
export const RAIL_POPOVER_PLACEMENT = {
  side: 'right',
  align: 'end',
  sideOffset: 20,
  collisionPadding: STATUS_POPOVER_EDGE_GAP
} as const
