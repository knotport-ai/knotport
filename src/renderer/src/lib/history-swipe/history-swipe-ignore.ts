/** Put on any element whose subtree owns horizontal swipes; `="false"` does not count. */
export const HISTORY_SWIPE_IGNORE_ATTRIBUTE = 'data-knotport-history-swipe-ignore'

// Surfaces that own horizontal gestures even when they can't scroll that way right now.
const IGNORED_SURFACES = [
  `[${HISTORY_SWIPE_IGNORE_ATTRIBUTE}]:not([${HISTORY_SWIPE_IGNORE_ATTRIBUTE}="false"])`,
  // Terminal
  '.xterm-container',
  '.xterm',
  // Code editors and diff views
  '.monaco-editor',
  '.monaco-diff-editor',
  'diffs-container',
  '[data-native-chat-code-content]',
  // Tables and grids
  'table',
  '[role="table"]',
  '[role="grid"]',
  '[role="treegrid"]',
  // Carousels (localized aria-roledescription values carry the attribute instead)
  '[aria-roledescription="carousel"]',
  // The built-in browser keeps its own history
  'webview',
  '[data-browser-page-pane-id]',
  '[data-browser-annotate-page]',
  // Dialogs and floating layers (menus, popovers, selects) over the page; inline lists still swipe
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-radix-popper-content-wrapper]'
].join(',')

const SCROLLABLE_OVERFLOW = /^(auto|scroll|overlay)$/

export type HorizontalScrollProbe = {
  overflowX: string
  /** CSS `direction` */
  direction: string
  flexDirection: string
  display: string
  scrollWidth: number
  clientWidth: number
  scrollLeft: number
  /** Text inputs scroll their own value without an overflow style. */
  isTextInput: boolean
}

/** Whether a wheel `deltaX` would scroll this box rather than reach the page. */
export function canScrollTowardDelta(probe: HorizontalScrollProbe, deltaX: number): boolean {
  if (deltaX === 0 || (!probe.isTextInput && !SCROLLABLE_OVERFLOW.test(probe.overflowX))) {
    return false
  }
  const range = probe.scrollWidth - probe.clientWidth
  if (range <= 1) {
    return false
  }
  // RTL and row-reverse boxes start at the right edge, where scrollLeft is 0 and goes negative.
  const startsAtRight =
    Math.abs(probe.scrollLeft) > 1
      ? probe.scrollLeft < 0
      : (probe.direction === 'rtl') !==
        ((probe.display === 'flex' || probe.display === 'inline-flex') &&
          probe.flexDirection === 'row-reverse')
  const fromLeft = startsAtRight ? probe.scrollLeft + range : probe.scrollLeft
  return deltaX < 0 ? fromLeft > 1 : fromLeft < range - 1
}

// Geometry is read only for boxes that can scroll sideways at all, so most ancestors cost a style read.
function probeElement(element: Element): HorizontalScrollProbe | null {
  const style = getComputedStyle(element)
  const isTextInput =
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && element.type !== 'range')
  if (!isTextInput && !SCROLLABLE_OVERFLOW.test(style.overflowX)) {
    return null
  }
  return {
    overflowX: style.overflowX,
    direction: style.direction,
    flexDirection: style.flexDirection,
    display: style.display,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollLeft: element.scrollLeft,
    isTextInput
  }
}

/**
 * Whether a horizontal swipe starting at `target` belongs to the content under the pointer rather
 * than to page history. Runs once per gesture, when its axis locks, never per wheel event.
 */
export function isHistorySwipeIgnoredAt(target: EventTarget | null, deltaX: number): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  if (target.closest(IGNORED_SURFACES)) {
    return true
  }
  // The app's root boxes clip; any ancestor that really scrolls this way keeps the swipe.
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element === document.body || element === document.documentElement) {
      break
    }
    const probe = probeElement(element)
    if (probe && canScrollTowardDelta(probe, deltaX)) {
      return true
    }
  }
  return false
}
