import type { LoaderInk, LoaderRgb } from './semantic-loader-paint'

let probe: CanvasRenderingContext2D | null = null

function probeContext(): CanvasRenderingContext2D | null {
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext(
    '2d',
    { willReadFrequently: true }
  )
  return probe
}

/** Paints the colours over each other, first at the bottom, and reads the opaque result back.
 *  The canvas resolves any CSS colour, `color-mix()` and `oklch()` included. */
function flatten(context: CanvasRenderingContext2D, colors: readonly string[]): LoaderRgb {
  for (const color of colors) {
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
  }
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data
  return [red, green, blue]
}

const isTransparent = (color: string): boolean =>
  color === '' ||
  color === 'transparent' ||
  /^rgba\(.*,\s*0\)$/.test(color) ||
  /\/\s*0(?:\.0+)?\)$/.test(color)

/** The ink the element inherits and the surface it stands on: every fill behind it, bottom up. */
export function readLoaderInk(element: Element): LoaderInk | null {
  const context = probeContext()
  if (!context) {
    return null
  }
  const fills: string[] = []
  for (let node: Element | null = element; node; node = node.parentElement) {
    const fill = getComputedStyle(node).backgroundColor
    if (!isTransparent(fill)) {
      fills.unshift(fill)
    }
  }
  context.clearRect(0, 0, 1, 1)
  const surface = flatten(context, ['Canvas', ...fills])
  return { surface, ink: flatten(context, [getComputedStyle(element).color]) }
}

const listeners = new Set<() => void>()
let themeObserver: MutationObserver | null = null

/** Themes and accents are classes, attributes and variables on the root element. */
export function onLoaderThemeChange(listener: () => void): () => void {
  listeners.add(listener)
  if (!themeObserver) {
    themeObserver = new MutationObserver(() => listeners.forEach((notify) => notify()))
    themeObserver.observe(document.documentElement, { attributes: true })
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      themeObserver?.disconnect()
      themeObserver = null
    }
  }
}
