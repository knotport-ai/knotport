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

/** On text while it plays. */
export const PLAYING_ATTRIBUTE = 'data-native-chat-text-playing'

/** Generated from the numbers above, so the letters' looks have one source. An element takes a style for every
 *  highlight that could color it, so the rules reach only text that is playing: applied everywhere, one hover in a long
 *  chat resolved forty-nine styles for each element it touched. `reach` is `root` where elements inherit their parent's
 *  highlights. Matching every descendant instead makes each change in playing text restyle the text around it. */
export function streamingTextHighlightCss(reach: 'root' | 'descendants'): string {
  const rule = (name: string, color: string): string => {
    const root = `[${PLAYING_ATTRIBUTE}]::highlight(${name})`
    const selector =
      reach === 'root' ? root : `${root}, [${PLAYING_ATTRIBUTE}] ::highlight(${name})`
    return `${selector} { color: ${color}; }`
  }
  const levels = Array.from({ length: SOFT_EDGE_LEVELS }, (_, level) =>
    rule(softEdgeHighlightName(level), softEdgeColor(level))
  )
  return [...levels, rule(DECODE_HIGHLIGHT, 'transparent')].join('\n')
}

/** Whether an element takes its parent's highlight styles, which not every browser does. Asked once the rules for
 *  `root` are in the page. */
export function highlightsInherit(): boolean {
  const root = document.createElement('span')
  root.setAttribute(PLAYING_ATTRIBUTE, '')
  const child = root.appendChild(document.createElement('span'))
  document.body.append(root)
  const { color } = getComputedStyle(child, `::highlight(${DECODE_HIGHLIGHT})`)
  root.remove()
  return color === 'rgba(0, 0, 0, 0)'
}
