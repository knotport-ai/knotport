import { createDecodeLayer, type DecodingLetter } from './decode-layer'
import {
  DECODE_HIGHLIGHT,
  highlightsInherit,
  PLAYING_ATTRIBUTE,
  SOFT_EDGE_REACH,
  softEdgeHighlightName,
  softEdgeLevel,
  streamingTextHighlightCss
} from './soft-edge-tint'
import { DECODE_MAX_NEW_LETTERS, DECODE_TAIL_LETTERS } from './streaming-text-defaults'
import { streamingTextFrameLoop } from './streaming-text-frame-loop'
import { createStreamingTextReader, type StreamingTextLetter } from './streaming-text-letters'
import {
  advanceTextEdges,
  firstUnsettledLetter,
  growTextEdges,
  lettersPastEdge,
  settledTextEdges
} from './text-edges'

// One painter for every streaming text in the window. It never touches the text React draws: CSS
// highlights color letters in place, so nothing is split, reflowed or put on a layer of its own.

/** A gap this long means the window was not drawing; text that came meanwhile is simply there. */
const MISSED_FRAMES_MS = 400

type SurfacePaint = { name: string; ranges: StaticRange[] }[]

export type StreamingTextSurface = {
  /** Text drawn so far shows as it is, with nothing left to play. */
  settle: () => void
  /** No more text comes: what is playing finishes, then the surface lets go. */
  end: () => void
}

export type StreamingTextSurfaceOptions = {
  /** A reply's words take the soft edge or stay plain here; its code always decodes. A step's line
   *  decodes whole, and only from where its words changed. */
  kind: 'soft-edge' | 'code-only' | 'step'
  /** The text already there is new too, as in a line that has just been added. */
  playsFromStart?: boolean
}

const surfaces = new Map<object, () => SurfacePaint>()
const frameSteps = new Map<object, (at: number) => void>()
/** The surface of each element, so one that starts again never plays beside its last. */
const detachByRoot = new WeakMap<HTMLElement, () => void>()
let frame: number | undefined
let highlights: Map<string, Highlight> | undefined

/** Without CSS highlights (older browsers), text shows a step at a time, unadorned. */
export function supportsStreamingTextEffects(): boolean {
  return (
    typeof Highlight === 'function' &&
    typeof StaticRange === 'function' &&
    typeof CSS !== 'undefined' &&
    'highlights' in CSS &&
    CSS.highlights !== undefined
  )
}

function paintSurfaces(): void {
  if (!highlights) {
    highlights = new Map()
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(streamingTextHighlightCss('root'))
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    if (!highlightsInherit()) {
      sheet.replaceSync(streamingTextHighlightCss('descendants'))
    }
  }
  highlights.forEach((highlight) => highlight.clear())
  for (const paint of surfaces.values()) {
    for (const { name, ranges } of paint()) {
      let highlight = highlights.get(name)
      if (!highlight) {
        highlight = new Highlight()
        // Find's matches and other highlights stay above the edge.
        highlight.priority = -1
        highlights.set(name, highlight)
        CSS.highlights.set(name, highlight)
      }
      for (const range of ranges) {
        highlight.add(range)
      }
    }
  }
}

function runFrame(at: number): void {
  frame = undefined
  for (const step of frameSteps.values()) {
    step(at)
  }
  paintSurfaces()
  requestFrame()
}

function requestFrame(): void {
  if (frameSteps.size > 0) {
    frame ??= streamingTextFrameLoop.request(runFrame)
  }
}

function commonPrefix(a: string, b: string): number {
  let length = 0
  while (length < a.length && a[length] === b[length]) {
    length += 1
  }
  return length
}

/** Letters side by side in one node that look the same share a range. */
function addLetter(ranges: StaticRange[], { node, start, end }: StreamingTextLetter): void {
  const last = ranges.at(-1)
  if (last?.endContainer === node && last.endOffset === start) {
    ranges.pop()
    start = last.startOffset
  }
  ranges.push(
    new StaticRange({
      startContainer: node,
      startOffset: start,
      endContainer: node,
      endOffset: end
    })
  )
}

/** Plays text as it is added to `root`. Offsets key every letter, so drawing the same text again,
 *  in whatever elements, plays nothing again. */
export function attachStreamingText(
  root: HTMLElement,
  { kind, playsFromStart = false }: StreamingTextSurfaceOptions
): StreamingTextSurface {
  detachByRoot.get(root)?.()
  const id = {}
  const reader = createStreamingTextReader(root)
  // Drawing stand-ins is this surface's own change, not new text.
  const decode = createDecodeLayer(root, () => observer.takeRecords())
  const reach = kind === 'soft-edge' ? SOFT_EDGE_REACH : DECODE_TAIL_LETTERS
  let text = kind === 'step' && !playsFromStart ? reader.text() : ''
  let state = settledTextEdges(playsFromStart ? 0 : reader.length())
  let letters: StreamingTextLetter[] = []
  let lastFrame: number | undefined
  let ended = false

  const paint = (): SurfacePaint => {
    const byName = new Map<string, StaticRange[]>()
    const decoding: DecodingLetter[] = []
    for (const letter of letters) {
      const past = lettersPastEdge(state, letter.at)
      if (past === undefined) {
        continue
      }
      let name: string
      if (kind === 'step' || letter.code) {
        if (past >= DECODE_TAIL_LETTERS) {
          continue
        }
        name = DECODE_HIGHLIGHT
        if (past >= 0) {
          decoding.push({ letter, past })
        }
      } else {
        const level = kind === 'soft-edge' ? softEdgeLevel(past) : undefined
        if (level === undefined) {
          continue
        }
        name = softEdgeHighlightName(level)
      }
      const ranges = byName.get(name) ?? []
      byName.set(name, ranges)
      addLetter(ranges, letter)
    }
    decode.draw(decoding, performance.now())
    return Array.from(byName, ([name, ranges]) => ({ name, ranges }))
  }
  const detach = (): void => {
    detachByRoot.delete(root)
    root.removeAttribute(PLAYING_ATTRIBUTE)
    observer.disconnect()
    frameSteps.delete(id)
    decode.clear()
    if (surfaces.delete(id)) {
      paintSurfaces()
    }
  }
  const readLetters = (): void => {
    letters = reader.letters(firstUnsettledLetter(state, reach))
  }
  const step = (at: number): void => {
    const elapsed = lastFrame === undefined ? 0 : at - lastFrame
    lastFrame = at
    if (elapsed > MISSED_FRAMES_MS) {
      state = settledTextEdges(state.length)
    }
    state = advanceTextEdges(state, Math.max(0, elapsed) / 1000, reach)
    if (state.edges.length > 0) {
      return
    }
    letters = []
    lastFrame = undefined
    frameSteps.delete(id)
    if (ended) {
      detach()
    }
  }
  const play = (): void => {
    if (state.edges.length > 0) {
      readLetters()
      surfaces.set(id, paint)
      frameSteps.set(id, step)
      requestFrame()
    } else {
      letters = []
    }
    if (surfaces.has(id)) {
      paintSurfaces()
    }
  }
  const read = (records: readonly MutationRecord[]): void => {
    reader.changed(records)
    decode.moved()
    const length = reader.length()
    let from = state.length
    if (kind === 'step') {
      const next = reader.text()
      from = commonPrefix(text, next)
      text = next
      if (length - from > DECODE_MAX_NEW_LETTERS) {
        state = settledTextEdges(length)
        return
      }
    }
    state = growTextEdges(state, length, Math.min(from, state.length))
  }
  const observer = new MutationObserver((records) => {
    read(records)
    play()
  })
  detachByRoot.set(root, detach)
  root.setAttribute(PLAYING_ATTRIBUTE, '')
  observer.observe(root, { childList: true, characterData: true, subtree: true })
  if (playsFromStart) {
    read([])
    play()
  }
  return {
    settle: () => {
      read(observer.takeRecords())
      state = settledTextEdges(state.length)
      play()
    },
    end: () => {
      ended = true
      const records = observer.takeRecords()
      if (records.length > 0) {
        read(records)
        play()
      }
      if (state.edges.length === 0) {
        detach()
      }
    }
  }
}
