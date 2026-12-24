import { DECODE_TAIL_LETTERS } from './streaming-text-defaults'
import { decodeOpacity, decodeStandIn } from './decode-stand-ins'
import type { StreamingTextLetter } from './streaming-text-letters'

export type DecodingLetter = { letter: StreamingTextLetter; past: number }

/** Stand-ins change more slowly than this, so drawing them more often shows nothing new. */
const DRAW_EVERY_MS = 1000 / 30 - 6

/** Where a letter sits in its layer; null where the text is cut off before it. */
type LetterBox = { x: number; y: number; width: number; height: number } | null

type Mark = { element: HTMLElement; shown: boolean; look: string; place: LetterBox; glyph: string }
type Layer = { element: HTMLElement; marks: Mark[] }

/** Where text is cut off (an ellipsis, a line clamp), nothing may stand in for letters past the cut. */
function visibleBox(node: Text): DOMRect | undefined {
  const parent = node.parentElement
  return parent &&
    (parent.scrollWidth > parent.clientWidth || parent.scrollHeight > parent.clientHeight)
    ? parent.getBoundingClientRect()
    : undefined
}

function createMark(layer: HTMLElement): Mark {
  const element = document.createElement('span')
  element.style.visibility = 'hidden'
  layer.append(element)
  return { element, shown: false, look: '', place: null, glyph: '' }
}

function hideMark(mark: Mark): void {
  if (mark.shown) {
    mark.shown = false
    mark.element.style.visibility = 'hidden'
  }
}

function showMark(mark: Mark, box: NonNullable<LetterBox>, glyph: string, look: string): void {
  const { style } = mark.element
  if (mark.place !== box) {
    mark.place = box
    style.width = `${box.width}px`
    style.height = `${box.height}px`
    style.lineHeight = `${box.height}px`
    style.transform = `translate3d(${box.x}px,${box.y}px,0)`
  }
  if (mark.look !== look) {
    mark.look = look
    style.opacity = look
  }
  if (mark.glyph !== glyph) {
    mark.glyph = glyph
    mark.element.setAttribute('data-glyph', glyph)
  }
  if (!mark.shown) {
    mark.shown = true
    style.visibility = 'visible'
  }
}

/** Draws stand-ins over letters that keep their own place, so no line changes width. The glyphs
 *  are generated content in an aria-hidden layer: they are never read out, found or copied.
 *  `onDrawn` runs after the layer changes the page. */
export function createDecodeLayer(owner: HTMLElement, onDrawn: () => void) {
  const layers = new Map<HTMLElement, Layer>()
  // A letter holds its place until the text or its column changes, so it is measured once.
  const boxes = new Map<Text, Map<number, LetterBox>>()
  let wanted: readonly DecodingLetter[] = []
  let drawnAt = -Infinity
  const hostOf = (letter: StreamingTextLetter): HTMLElement =>
    // Code scrolls inside its own box, so its stand-ins scroll with it.
    (letter.code && letter.node.parentElement?.closest('pre')) || owner
  const layerFor = (letter: StreamingTextLetter): Layer => {
    const host = hostOf(letter)
    let layer = layers.get(host)
    if (!layer) {
      const element = document.createElement('span')
      element.setAttribute('aria-hidden', 'true')
      element.setAttribute('data-native-chat-decode-layer', '')
      layer = { element, marks: [] }
      for (let index = 0; index < DECODE_TAIL_LETTERS; index += 1) {
        layer.marks.push(createMark(element))
      }
      layers.set(host, layer)
    }
    if (layer.element.parentNode !== host) {
      host.setAttribute('data-native-chat-decode-host', '')
      host.append(layer.element)
    }
    return layer
  }
  const boxOf = ({ node, start }: StreamingTextLetter): LetterBox | undefined =>
    boxes.get(node)?.get(start)
  const removeLayers = (): void => {
    layers.forEach(({ element }, host) => {
      element.remove()
      host.removeAttribute('data-native-chat-decode-host')
    })
    layers.clear()
  }
  /** Reads every new letter before the first write. */
  const measure = (): void => {
    const range = document.createRange()
    const origins = new Map<Layer, DOMRect>()
    for (const { letter } of wanted) {
      if (boxOf(letter) !== undefined || !letter.node.isConnected) {
        continue
      }
      const layer = layerFor(letter)
      const origin = origins.get(layer) ?? layer.element.getBoundingClientRect()
      origins.set(layer, origin)
      range.setStart(letter.node, letter.start)
      range.setEnd(letter.node, letter.end)
      const box = range.getBoundingClientRect()
      const cut = letter.code ? undefined : visibleBox(letter.node)
      const inNode = boxes.get(letter.node) ?? new Map<number, LetterBox>()
      boxes.set(letter.node, inNode)
      inNode.set(
        letter.start,
        cut && (box.right > cut.right - box.height / 2 || box.bottom > cut.bottom + 1)
          ? null
          : {
              x: box.left - origin.left,
              y: box.top - origin.top,
              width: box.width,
              height: box.height
            }
      )
    }
  }
  const write = (now: number): void => {
    drawnAt = now
    const used = new Map<Layer, number>()
    for (const { letter, past } of wanted) {
      const box = boxOf(letter)
      if (!box) {
        continue
      }
      const layer = layerFor(letter)
      const index = used.get(layer) ?? 0
      used.set(layer, index + 1)
      const mark = layer.marks[index] ?? createMark(layer.element)
      layer.marks[index] = mark
      showMark(
        mark,
        box,
        decodeStandIn(letter.node.data.slice(letter.start, letter.end), letter.at, now),
        decodeOpacity(past).toFixed(2)
      )
    }
    for (const layer of layers.values()) {
      layer.marks.slice(used.get(layer) ?? 0).forEach(hideMark)
    }
    onDrawn()
  }
  // Text was just drawn when its letters are asked for, so measuring at once would lay the page out an extra time.
  // A resize observer reports after the frame's own layout and before its paint, where reading costs nothing.
  const afterLayout =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          boxes.clear()
          if (wanted.length > 0) {
            measure()
            write(performance.now())
          }
        })
  return {
    /** The text changed: every letter may have moved. */
    moved(): void {
      boxes.clear()
      drawnAt = -Infinity
    },
    draw(letters: readonly DecodingLetter[], now: number): void {
      wanted = letters
      if (letters.length === 0) {
        if (layers.size > 0) {
          removeLayers()
          onDrawn()
        }
        return
      }
      if (letters.every(({ letter }) => boxOf(letter) !== undefined)) {
        if (now - drawnAt >= DRAW_EVERY_MS) {
          write(now)
        }
        return
      }
      if (!afterLayout) {
        measure()
        write(now)
        return
      }
      // Observing again asks for a report in this frame even where nothing changed size.
      afterLayout.unobserve(owner)
      afterLayout.observe(owner)
    },
    clear(): void {
      afterLayout?.disconnect()
      wanted = []
      boxes.clear()
      removeLayers()
    }
  }
}
