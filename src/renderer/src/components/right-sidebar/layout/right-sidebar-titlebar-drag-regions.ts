// Electron drag hit testing ignores z-index; leave the strip draggable and opt out only actual controls.
export const RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME = 'right-sidebar-header-no-drag'

export const RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_CLASS_NAME =
  'right-sidebar-activity-strip flex min-w-0 flex-1 items-center self-stretch overflow-hidden pl-tab-strip-inset pr-tab-strip-shoulder'
// Horizontal padding of each strip (none before the first tab, 10px on each side), which its measured width includes.
export const RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_PADDING = 10
export const RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_PADDING = 20

// With desktop window chrome this strip opens the panel card, so status dots ring the card's surface.
export const RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_CLASS_NAME =
  'right-sidebar-activity-strip flex shrink-0 items-center pl-tab-strip-inset pr-tab-strip-shoulder [--activity-bar-surface:var(--sidebar)]'
