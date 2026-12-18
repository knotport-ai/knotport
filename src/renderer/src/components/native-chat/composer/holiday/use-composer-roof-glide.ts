import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

export const COMPOSER_ROOF_GLIDE_MS = 260
export const COMPOSER_ROOF_GLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const POPOVER_SLOT = '[data-composer-popover-slot]'

type Glide = { layer: Element; from: number; animation: Animation }

/** How far a running glide still holds its layer from where layout puts it (a finished or
 *  cancelled glide has no progress, so none). */
function shownOffset(glide: Glide | null): number {
  const progress = glide?.animation.effect?.getComputedTiming().progress
  return glide && typeof progress === 'number' ? glide.from * (1 - progress) : 0
}

/** The card the roof rests on: next after the band, past an in-flow popover slot. */
function restingSurface(band: Element): Element | null {
  const next = band.nextElementSibling
  return next?.matches(POPOVER_SLOT) ? next.nextElementSibling : next
}

/** Lock the looping hat, bell, snowfall and switch animations to the document clock, so the roof
 *  redrawn on another layer carries on mid-sway instead of restarting. */
export function alignHolidayLoops(layer: Element | null): void {
  if (!layer || typeof layer.getAnimations !== 'function' || typeof CSSAnimation === 'undefined') {
    return
  }
  for (const animation of layer.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation) {
      animation.startTime = 0
    }
  }
}

function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Keeps the roof gliding instead of jumping whenever the edge it rests on moves relative to the
 * card: a menu opening (the roof moves onto the menu's layer), growing or shrinking as it filters,
 * or closing. Positions are read against the card, so the card itself growing or the window
 * moving never animates. Transform-only (FLIP), so layout is never touched; reduced motion snaps.
 */
export function useComposerRoofGlide(
  band: RefObject<HTMLElement | null>,
  layer: RefObject<HTMLElement | null>,
  host: HTMLElement | null,
  follow: ((measure: (() => void) | null) => void) | undefined
): void {
  const rest = useRef<number | null>(null)
  const glide = useRef<Glide | null>(null)
  const measure = useCallback(() => {
    const bandElement = band.current
    const layerElement = layer.current
    const surface = bandElement ? restingSurface(bandElement) : null
    // A hidden pane measures zero; keep the last real position until it shows again.
    if (!layerElement || !surface || surface.getClientRects().length === 0) {
      return
    }
    const running = glide.current
    const own = running?.layer === layerElement ? shownOffset(running) : 0
    const next =
      layerElement.getBoundingClientRect().top - own - surface.getBoundingClientRect().top
    const previous = rest.current
    rest.current = next
    if (previous === null) {
      return
    }
    // Start where the roof shows now (mid-glide included), on whichever layer it was drawn.
    const from = previous + shownOffset(running) - next
    if (Math.abs(from - own) < 0.5) {
      return
    }
    running?.animation.cancel()
    glide.current = null
    if (Math.abs(from) < 0.5 || reducedMotion() || typeof layerElement.animate !== 'function') {
      return
    }
    glide.current = {
      layer: layerElement,
      from,
      animation: layerElement.animate(
        [{ transform: `translate3d(0, ${from}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
        { duration: COMPOSER_ROOF_GLIDE_MS, easing: COMPOSER_ROOF_GLIDE_EASING }
      )
    }
  }, [band, layer])

  // Mount, and each hand-over between the card and an open menu's layer.
  useLayoutEffect(() => measure(), [host, measure])

  // An in-flow menu (People, Groups) sits between the band and the card and moves the band itself.
  useLayoutEffect(() => {
    const slot = band.current?.nextElementSibling
    if (!slot?.matches(POPOVER_SLOT) || typeof ResizeObserver !== 'function') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(slot)
    return () => observer.disconnect()
  }, [band, measure])

  // A portaled menu reports each placement, so the roof follows it as it filters.
  useLayoutEffect(() => {
    follow?.(measure)
    return () => follow?.(null)
  }, [follow, measure])

  useEffect(() => () => glide.current?.animation.cancel(), [])
}
