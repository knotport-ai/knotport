import { decodeOpacity, decodeStandIn } from './decode-stand-ins'
import type { StreamingTextLetter } from './streaming-text-letters'

export type DecodingLetter = { letter: StreamingTextLetter; past: number }

/** Where text is cut off (an ellipsis, a line clamp), nothing may stand in for letters past the cut. */
function visibleBox(node: Text): DOMRect | undefined {
  const parent = node.parentElement
  return parent &&
    (parent.scrollWidth > parent.clientWidth || parent.scrollHeight > parent.clientHeight)
    ? parent.getBoundingClientRect()
    : undefined
}

/** Draws stand-ins over letters that keep their own place, so no line changes width. The glyphs
 *  are generated content in an aria-hidden layer: they are never read out, found or copied. */
export function createDecodeLayer(owner: HTMLElement) {
  const layers = new Map<HTMLElement, HTMLElement>()
  const layerFor = (letter: StreamingTextLetter): HTMLElement => {
    // Code scrolls inside its own box, so its stand-ins scroll with it.
    const host = (letter.code && letter.node.parentElement?.closest('pre')) || owner
    let layer = layers.get(host)
    if (!layer) {
      layer = document.createElement('span')
      layer.setAttribute('aria-hidden', 'true')
      layer.setAttribute('data-native-chat-decode-layer', '')
      layers.set(host, layer)
    }
    if (layer.parentNode !== host) {
      host.setAttribute('data-native-chat-decode-host', '')
      host.append(layer)
    }
    return layer
  }
  const remove = (host: HTMLElement, layer: HTMLElement): void => {
    layer.remove()
    host.removeAttribute('data-native-chat-decode-host')
    layers.delete(host)
  }
  return {
    draw(letters: readonly DecodingLetter[], now: number): void {
      // Every measurement comes before the first write, so a frame lays out at most once.
      const range = document.createRange()
      const drawn = new Map<HTMLElement, { css: string; glyph: string }[]>()
      for (const { letter, past } of letters) {
        const layer = layerFor(letter)
        range.setStart(letter.node, letter.start)
        range.setEnd(letter.node, letter.end)
        const box = range.getBoundingClientRect()
        const cut = letter.code ? undefined : visibleBox(letter.node)
        const marks = drawn.get(layer) ?? []
        drawn.set(layer, marks)
        if (cut && (box.right > cut.right - box.height / 2 || box.bottom > cut.bottom + 1)) {
          continue
        }
        const origin = layer.getBoundingClientRect()
        marks.push({
          glyph: decodeStandIn(letter.node.data.slice(letter.start, letter.end), letter.at, now),
          css: `left:${box.left - origin.left}px;top:${box.top - origin.top}px;width:${box.width}px;height:${box.height}px;line-height:${box.height}px;opacity:${decodeOpacity(past).toFixed(3)}`
        })
      }
      for (const [host, layer] of layers) {
        const marks = drawn.get(layer)
        if (!marks) {
          remove(host, layer)
          continue
        }
        while (layer.childElementCount > marks.length) {
          layer.lastElementChild?.remove()
        }
        marks.forEach(({ css, glyph }, index) => {
          const mark = layer.children[index] ?? layer.appendChild(document.createElement('span'))
          mark.setAttribute('style', css)
          mark.setAttribute('data-glyph', glyph)
        })
      }
    },
    clear(): void {
      layers.forEach((layer, host) => remove(host, layer))
    }
  }
}
