import { createContext, useContext, type CSSProperties } from 'react'

/** The z-index of the floating layer a component renders in; 0 is the app itself. Every floating
 *  primitive provides its own z here, so whatever opens from inside it can stack above it. */
export const OverlayLayerContext = createContext(0)

/** Each floating surface's z-index when nothing it was opened from sits higher. */
export const OVERLAY_TIER = {
  dialog: 50,
  sheet: 50,
  hoverCard: 50,
  picker: 50,
  popover: 60,
  menu: 70,
  tooltip: 90
} as const

/** Open-order layering: a floating layer keeps its own tier, or stacks one step above the layer it
 *  was opened from when that is higher, so it never opens behind it. */
export function layerZ(tier: number, parent: number): number {
  return Math.max(tier, parent + 1)
}

export function useOverlayLayer(): number {
  return useContext(OverlayLayerContext)
}

// `z-50`, `z-[80]`, `!z-[150]`; variant-prefixed classes do not set the resting tier.
const Z_CLASS = /^!?z-(?:(\d+)|\[(\d+)\])$/

/** A caller's own tier for a surface: a numeric `style.zIndex`, else the last unprefixed z class
 *  (the one `cn()` keeps), else the surface's default. */
export function ownLayerTier(tier: number, className?: string, style?: CSSProperties): number {
  if (style?.zIndex !== undefined) {
    const fromStyle = Number(style.zIndex)
    if (Number.isFinite(fromStyle)) {
      return fromStyle
    }
  }
  let fromClass: number | undefined
  for (const token of className?.split(/\s+/) ?? []) {
    const match = Z_CLASS.exec(token)
    if (match) {
      fromClass = Number(match[1] ?? match[2])
    }
  }
  return fromClass ?? tier
}

export type OverlayLayer = {
  /** The surface's z-index, which surfaces opened from it stack above. */
  z: number
  /** Set inline only when the rule lifts the surface above its own tier, so a surface that is not
   *  nested renders exactly as its classes say. */
  zIndex: number | undefined
  /** The caller's `style`, with `zIndex` when the rule lifted the surface. */
  style: CSSProperties | undefined
}

/** Where a floating surface stacks, from the layer it was opened from and the caller's own tier. */
export function useOverlayLayerZ(
  tier: number,
  className?: string,
  style?: CSSProperties
): OverlayLayer {
  const own = ownLayerTier(tier, className, style)
  const z = layerZ(own, useOverlayLayer())
  return z === own
    ? { z, zIndex: undefined, style }
    : { z, zIndex: z, style: { ...style, zIndex: z } }
}

/** `style` plus Electron's `-webkit-app-region: no-drag`, which React's CSS types leave out: the
 *  titlebar's drag region ignores z-index and would take presses meant for a surface over it. */
export function noDragStyle(style: CSSProperties | undefined): CSSProperties {
  const noDrag: CSSProperties & { WebkitAppRegion: 'no-drag' } = {
    ...style,
    WebkitAppRegion: 'no-drag'
  }
  return noDrag
}
