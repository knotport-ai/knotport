import { createContext, useCallback, useMemo, useRef, useState } from 'react'

// The holiday band reserves the sky above a composer; its roof (snow rim, hat, holly, snowfall and
// snowflake switch) rests on the card. A menu that opens over the band lends its top edge instead,
// and the roof rides it there, so the menu itself still sits as close to the card as with no band.

/** How far the roof's snowfall and switch reach above the edge it rests on (the band's height). */
export const COMPOSER_ROOF_HEADROOM = 44

const ROOF_BAND = '[data-composer-roof-band]'

export type ComposerRoof = {
  /** An open menu hands over its placed top edge; the returned release gives the roof back. */
  lend: (host: HTMLElement) => () => void
  /** The lent menu moved or resized, so the roof re-measures to stay on its edge. */
  moved: () => void
  /** The roof registers how it re-measures; null when it goes. */
  follow: (measure: (() => void) | null) => void
}

/** Stable, so a menu's placement effect never restarts when the roof changes hands. */
export const ComposerRoofContext = createContext<ComposerRoof | null>(null)
/** The edge the roof rides while a menu is open, or null while it rests on the card. */
export const ComposerRoofHostContext = createContext<HTMLElement | null>(null)

export function useComposerRoofProvider(): { roof: ComposerRoof; host: HTMLElement | null } {
  const [host, setHost] = useState<HTMLElement | null>(null)
  const measure = useRef<(() => void) | null>(null)
  const lend = useCallback((element: HTMLElement) => {
    setHost(element)
    return () => setHost((current) => (current === element ? null : current))
  }, [])
  const moved = useCallback(() => measure.current?.(), [])
  const follow = useCallback((next: (() => void) | null) => {
    measure.current = next
  }, [])
  const roof = useMemo(() => ({ lend, moved, follow }), [lend, moved, follow])
  return { roof, host }
}

/** Whether a holiday band sits in this composer stack. */
export function composerHasRoofBand(anchor: Element): boolean {
  return anchor.querySelector(`:scope > ${ROOF_BAND}`) !== null
}

/** The composer stack's box for a menu above it, minus a leading holiday band: the menu sits on the
 *  first real surface (the card, or a notice above it) exactly as it does with no band. */
export function composerMenuAnchorRect(anchor: Element, marker: Element | null) {
  const box = anchor.getBoundingClientRect()
  let top = box.top
  for (const child of Array.from(anchor.children)) {
    const rect = child.getBoundingClientRect()
    // The menu's own marker and empty live regions take no room.
    if (child === marker || rect.height === 0) {
      continue
    }
    if (!child.matches(ROOF_BAND)) {
      break
    }
    top = rect.bottom
  }
  const height = Math.max(0, box.bottom - top)
  return {
    x: box.left,
    y: top,
    left: box.left,
    top,
    right: box.right,
    bottom: box.bottom,
    width: box.width,
    height
  }
}
