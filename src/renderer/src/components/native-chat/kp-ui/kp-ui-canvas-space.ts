import { createContext, useContext } from 'react'
import type { KpUiPlacedLabel } from './kp-ui-label-layout'
import type { KpUiInterval } from '../../../../../shared/kp-ui/figures/kp-ui-axis'

export const KP_UI_CANVAS_WIDTH = 688

/** Turns the units a drawing is written in into pixels, with y pointing up. */
export type KpUiCanvasSpace = {
  readonly height: number
  readonly x: (value: number) => number
  readonly y: (value: number) => number
  /** Pixels one unit takes along each axis. */
  readonly scaleX: number
  readonly scaleY: number
  readonly invert: (x: number, y: number) => { px: number; py: number }
}

const PADDING = 22
/** Below this share of the canvas, keeping one scale for both axes would waste it. */
const LEAST_USE = 0.34

/**
 * A unit is as long across as it is up, so circles and angles are true. Axes that count different
 * things, such as months and money, get a scale each.
 */
export function kpUiCanvasSpace(
  x: KpUiInterval,
  y: KpUiInterval,
  wanted: number | null
): KpUiCanvasSpace {
  const across = Math.abs(x[1] - x[0])
  const up = Math.abs(y[1] - y[0])
  const width = KP_UI_CANVAS_WIDTH - PADDING * 2
  const natural = (width * up) / across + PADDING * 2
  const height = wanted ?? Math.min(400, Math.max(160, natural))
  const inner = height - PADDING * 2
  const fitX = width / across
  const fitY = inner / up
  const one = Math.min(fitX, fitY)
  const even = one / Math.max(fitX, fitY) >= LEAST_USE
  const scaleX = even ? one : fitX
  const scaleY = even ? one : fitY
  const left = (KP_UI_CANVAS_WIDTH - across * scaleX) / 2
  const bottom = height - (height - up * scaleY) / 2
  const [lowX, lowY] = [Math.min(...x), Math.min(...y)]
  return {
    height,
    scaleX,
    scaleY,
    x: (value) => left + (value - lowX) * scaleX,
    y: (value) => bottom - (value - lowY) * scaleY,
    invert: (px, py) => ({ px: lowX + (px - left) / scaleX, py: lowY + (bottom - py) / scaleY })
  }
}

type KpUiDrawing = KpUiCanvasSpace & { readonly labels: ReadonlyMap<string, KpUiPlacedLabel> }

export const KpUiCanvasContext = createContext<KpUiDrawing | null>(null)

export function useKpUiCanvasSpace(): KpUiDrawing {
  const space = useContext(KpUiCanvasContext)
  if (!space) {
    throw new Error('A kp-ui shape was drawn outside its canvas')
  }
  return space
}

/** About how wide a label is, for keeping it inside its figure without measuring. */
export function kpUiTextWidth(text: string, size: number): number {
  let width = 0
  for (const char of text) {
    width += /[\u2E80-\uFFEF]/.test(char) ? 1 : /[A-Z0-9%]/.test(char) ? 0.64 : 0.54
  }
  return width * size
}
