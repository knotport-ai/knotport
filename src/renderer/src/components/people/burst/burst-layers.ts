// The two layers a burst draws while it moves: silhouettes that melt together under a filter, and
// the words above them, which no filter ever touches. Neither exists at rest.
import type { Box, BubbleLayout, Corners } from './burst-geometry'

const SVG = 'http://www.w3.org/2000/svg'
/** Steepens the blurred alpha around one half, so shapes that come close grow a bridge. */
const MELT_MATRIX = '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -12.5'
let filterCount = 0

function layer(): HTMLDivElement {
  const element = document.createElement('div')
  element.style.cssText = 'position:absolute;inset:0;pointer-events:none'
  return element
}

function alphaOf(color: string): number {
  const alpha = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(color) ?? /\/\s*([\d.]+)\)$/.exec(color)
  return alpha ? Number(alpha[1]) : 1
}

export type InkPiece = {
  element: HTMLElement
  place: (x: number, y: number, opacity: number, clip?: string) => void
}

/** Leaves only some messages of a merged bubble's words visible, each where it was. */
export function showInkParts(piece: InkPiece, shown: (index: number) => boolean): void {
  piece.element.querySelectorAll<HTMLElement>('[data-burst-part]').forEach((part, index) => {
    part.style.visibility = shown(index) ? '' : 'hidden'
  })
}

export class BurstLayers {
  private readonly host = layer()
  private readonly melt = layer()
  private readonly ink = layer()
  private readonly blur = document.createElementNS(SVG, 'feGaussianBlur')
  private readonly shapes: HTMLDivElement[] = []
  private readonly fill: string
  private readonly filter: string
  private readonly cornerShape: string

  constructor(root: HTMLElement, sample: BubbleLayout) {
    const id = `message-burst-melt-${(filterCount += 1)}`
    this.filter = `url(#${id})`
    const svg = document.createElementNS(SVG, 'svg')
    svg.setAttribute('width', '0')
    svg.setAttribute('height', '0')
    svg.style.position = 'absolute'
    const filter = document.createElementNS(SVG, 'filter')
    filter.id = id
    for (const [name, value] of [
      ['x', '0'],
      ['y', '0'],
      ['width', '100%'],
      ['height', '100%'],
      ['color-interpolation-filters', 'sRGB']
    ] as const) {
      filter.setAttribute(name, value)
    }
    this.blur.setAttribute('in', 'SourceGraphic')
    this.blur.setAttribute('stdDeviation', '0')
    const matrix = document.createElementNS(SVG, 'feColorMatrix')
    matrix.setAttribute('type', 'matrix')
    matrix.setAttribute('values', MELT_MATRIX)
    filter.append(this.blur, matrix)
    svg.append(filter)

    const surface = getComputedStyle(sample.bubble)
    this.cornerShape = surface.getPropertyValue('corner-shape')
    const alpha = alphaOf(surface.backgroundColor)
    // Overlapping silhouettes must stay one flat colour, so any transparency goes on the layer.
    this.fill = alpha < 1 ? `rgb(from ${surface.backgroundColor} r g b)` : surface.backgroundColor
    this.melt.style.opacity = String(alpha)
    const words = getComputedStyle(sample.text)
    Object.assign(this.ink.style, {
      color: words.color,
      font: words.font,
      lineHeight: words.lineHeight,
      letterSpacing: words.letterSpacing,
      wordSpacing: words.wordSpacing,
      overflowWrap: 'break-word',
      whiteSpace: 'pre-wrap'
    })
    this.host.dataset.burstLayers = ''
    this.host.setAttribute('aria-hidden', 'true')
    this.host.setAttribute('data-native-chat-find-skip', '')
    this.host.append(svg, this.melt, this.ink)
    root.append(this.host)
  }

  shape(index: number, box: Box | null, corners?: Corners): void {
    let shape = this.shapes[index]
    if (!shape) {
      shape = document.createElement('div')
      shape.style.cssText = 'position:absolute;left:0;top:0'
      shape.style.backgroundColor = this.fill
      shape.style.setProperty('corner-shape', this.cornerShape)
      this.shapes[index] = shape
      this.melt.append(shape)
    }
    shape.style.display = box ? '' : 'none'
    if (box) {
      shape.style.transform = `translate3d(${box.x}px,${box.y}px,0)`
      shape.style.width = `${box.w}px`
      shape.style.height = `${box.h}px`
      shape.style.borderRadius = corners?.map((corner) => `${corner}px`).join(' ') ?? '50%'
    }
  }

  setMelt(sigma: number): void {
    const active = sigma > 0.25
    this.melt.style.filter = active ? this.filter : ''
    if (active) {
      this.blur.setAttribute('stdDeviation', sigma.toFixed(3))
    }
  }

  /** Copies words or a time out of a bubble. The copy is drawing only: no ids, nothing to focus. */
  addInk(source: HTMLElement, box: Box): InkPiece {
    const element = document.createElement('div')
    const copy = source.cloneNode(true)
    if (!(copy instanceof HTMLElement)) {
      throw new TypeError('A cloned element is still an element')
    }
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const { name } of Array.from(node.attributes)) {
        if (
          name === 'id' ||
          name === 'tabindex' ||
          name === 'href' ||
          (name.startsWith('data-') && name !== 'data-burst-part')
        ) {
          node.removeAttribute(name)
        }
      }
    }
    copy.style.margin = '0'
    copy.style.width = '100%'
    element.style.cssText = 'position:absolute;left:0;top:0'
    // A hair wider than measured, so rounding cannot break the line.
    element.style.width = `${box.w + 0.5}px`
    element.append(copy)
    this.ink.append(element)
    return {
      element,
      place: (x, y, opacity, clip = '') => {
        element.style.transform = `translate3d(${x}px,${y}px,0)`
        element.style.opacity = String(opacity)
        element.style.clipPath = clip
      }
    }
  }

  remove(): void {
    this.host.remove()
  }
}
