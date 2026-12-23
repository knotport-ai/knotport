import {
  SOFT_EDGE_LETTERS,
  SOFT_EDGE_TINT_PERCENT,
  SOFT_EDGE_TINT_REACH
} from './streaming-text-defaults'

/** Letters behind the edge that still show it. */
export const SOFT_EDGE_REACH = SOFT_EDGE_LETTERS * SOFT_EDGE_TINT_REACH
/** One look per whole letter of distance; level 0 is a letter the edge has not reached. */
export const SOFT_EDGE_LEVELS = Math.ceil(SOFT_EDGE_REACH)

const SOFT_EDGE_HIGHLIGHT = 'native-chat-soft-edge'
export const DECODE_HIGHLIGHT = 'native-chat-decode'

export function softEdgeHighlightName(level: number): string {
  return `${SOFT_EDGE_HIGHLIGHT}-${level}`
}

/** The look of a letter the edge is `past` letters beyond; undefined once it is plain text. */
export function softEdgeLevel(past: number): number | undefined {
  const level = Math.max(0, Math.floor(past))
  return level >= SOFT_EDGE_LEVELS ? undefined : level
}

/** The theme's accent, clearing in OKLab to the text's own color while the letter turns solid. */
export function softEdgeColor(level: number): string {
  const opacity = Math.min(1, level / SOFT_EDGE_LETTERS) * 100
  const tint = SOFT_EDGE_TINT_PERCENT * (1 - Math.min(1, level / SOFT_EDGE_REACH) ** 2)
  const color = `color-mix(in oklab, var(--native-chat-streaming-tint) ${tint.toFixed(1)}%, currentColor)`
  return opacity >= 100
    ? color
    : `color-mix(in oklab, ${color} ${opacity.toFixed(1)}%, transparent)`
}

/** Generated from the numbers above, so the letters' looks have one source. */
export function streamingTextHighlightCss(): string {
  const levels = Array.from(
    { length: SOFT_EDGE_LEVELS },
    (_, level) => `::highlight(${softEdgeHighlightName(level)}) { color: ${softEdgeColor(level)}; }`
  )
  return [...levels, `::highlight(${DECODE_HIGHLIGHT}) { color: transparent; }`].join('\n')
}
