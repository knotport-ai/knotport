/** How wide the fade at the edge of a sideways scroller gets, in pixels. */
export const SCROLL_FADE_PX = 24

// A scroller can come to rest a fraction of a pixel short of its end.
const ROUNDING_PX = 1

/** A span across the screen, in viewport pixels. */
export type ScrollFadeSpan = { left: number; right: number }

/**
 * Fades each side of a sideways scroller that has more past it (`[data-scroll-fade]` in main.css).
 * A fade is never wider than what is left to scroll on its side, so it closes as the end comes in and
 * is gone at the end. It also stops short of `keepClear`, a part of the content that must stay whole.
 */
export function updateScrollFade(
  scroller: HTMLElement,
  { width = SCROLL_FADE_PX, keepClear }: { width?: number; keepClear?: ScrollFadeSpan | null } = {}
): void {
  const past = scroller.scrollWidth - scroller.clientWidth
  // Read right to left, a scroller starts at its right end and counts down from zero.
  const rtl = getComputedStyle(scroller).direction === 'rtl'
  let left = rtl ? past + scroller.scrollLeft : scroller.scrollLeft
  let right = past - left
  if (keepClear) {
    const view = scroller.getBoundingClientRect()
    if (keepClear.right > view.left && keepClear.left < view.right) {
      left = Math.min(left, keepClear.left - view.left)
      right = Math.min(right, view.right - keepClear.right)
    }
  }
  const fade = (room: number): number => (room > ROUNDING_PX ? Math.min(width, room) : 0)
  scroller.style.setProperty('--scroll-fade-left', `${fade(left)}px`)
  scroller.style.setProperty('--scroll-fade-right', `${fade(right)}px`)
  // No mask at all while nothing is hidden: it would cost the scroller a layer of its own.
  scroller.toggleAttribute('data-scroll-fade', fade(left) + fade(right) > 0)
}
