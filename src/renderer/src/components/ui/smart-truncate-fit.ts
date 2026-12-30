// Shortens the text of `SmartTruncate` labels to the room they have. All of them share one observer: it
// tells of every label a list mounts at once, before they are first drawn, so they are measured together
// and none is ever seen whole and then cut.
import { smartEllipsis, type SmartEllipsisMode } from '../../../../shared/text/middle-ellipsis'

type FittedLabel = { text: string; mode: SmartEllipsisMode; locale: string }
/** A label too long for its box, with the room it has as the canvas measures it. */
type LongLabel = FittedLabel & {
  element: Element
  room: number
  font: string
  letterSpacing: string
}

/** What a shortened label draws, on its element: nothing where not even an ellipsis has room. Absent
 *  while the text fits. */
const SHORTENED = 'data-shortened'

// Text measured a hair wider than the box it made for itself still fits.
const TOLERANCE_PX = 0.05

const labels = new Map<Element, FittedLabel>()
const whenWhole = new Set<() => void>()
let observer: ResizeObserver | null = null
let canvas: CanvasRenderingContext2D | null | undefined

/** Whether an element draws a shortened text in place of its own, or is a label about to: until the
 *  observer first tells of it, the page's own ellipsis cuts it. */
export function isShortened(element: Element): boolean {
  if (element.hasAttribute(SHORTENED)) {
    return true
  }
  const line = labels.has(element) ? element.firstElementChild : null
  return line !== null && line.scrollWidth > line.clientWidth
}

function canvasWidth(
  context: CanvasRenderingContext2D,
  text: string,
  { font, letterSpacing }: Pick<LongLabel, 'font' | 'letterSpacing'>
): number {
  context.font = font
  context.letterSpacing = letterSpacing
  return context.measureText(text).width
}

/** Only reads the page. Null while the whole text fits. */
function measure(element: Element, context: CanvasRenderingContext2D): LongLabel | null {
  const line = element.firstElementChild
  const label = labels.get(element)
  if (!line || !label) {
    return null
  }
  const range = document.createRange()
  range.selectNodeContents(line)
  const drawn = range.getBoundingClientRect().width
  const box = line.getBoundingClientRect().width
  if (drawn <= box + TOLERANCE_PX) {
    return null
  }
  const style = getComputedStyle(line)
  const type = {
    // `style.font` alone is empty for a label with tabular figures.
    font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
    letterSpacing: style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
  }
  // The page's own width of the same text settles what a canvas leaves out: kerning, tabular figures,
  // the zoom of a popover that is still opening.
  return {
    ...label,
    ...type,
    element,
    room: (canvasWidth(context, label.text, type) * box) / drawn
  }
}

function shorten(label: LongLabel, context: CanvasRenderingContext2D): void {
  const fits = (candidate: string): boolean => canvasWidth(context, candidate, label) <= label.room
  const shortest = smartEllipsis(label.text, label.mode, fits, label.locale)
  // It gives an ellipsis even where that has no room, and part of one would be drawn as a stray dot.
  const shortened = fits(shortest) ? shortest : ''
  if (label.element.getAttribute(SHORTENED) !== shortened) {
    label.element.setAttribute(SHORTENED, shortened)
  }
}

/** Reads every label before it changes any: one layout for a whole list. */
function fit(elements: readonly Element[]): void {
  canvas ??= document.createElement('canvas').getContext('2d')
  const context = canvas
  if (!context) {
    return
  }
  const measured = elements.map((element) => ({ element, long: measure(element, context) }))
  let madeWhole = false
  for (const { element, long } of measured) {
    if (long) {
      shorten(long, context)
    } else if (element.hasAttribute(SHORTENED)) {
      element.removeAttribute(SHORTENED)
      madeWhole = true
    }
  }
  // Letters that kern apart from the average can still leave one a pixel too long.
  const over = measured.flatMap(({ element, long }) => {
    const excess = element.scrollWidth - element.clientWidth
    if (!long || excess <= 0) {
      return []
    }
    const drawn = canvasWidth(context, element.getAttribute(SHORTENED) ?? '', long)
    return [{ ...long, room: drawn - excess }]
  })
  for (const label of over) {
    shorten(label, context)
  }
  if (madeWhole) {
    for (const tell of whenWhole) {
      tell()
    }
  }
}

function startObserver(): ResizeObserver {
  // A web font that arrives late changes how wide the text is, not the box around it.
  document.fonts?.addEventListener('loadingdone', () => fit([...labels.keys()]))
  return new ResizeObserver((entries) => fit(entries.map((entry) => entry.target)))
}

/** Tells of labels that show their whole text again, which new text or a web font can do without resizing
 *  anything, until the returned function is called. */
export function onLabelsWhole(tell: () => void): () => void {
  whenWhole.add(tell)
  return () => {
    whenWhole.delete(tell)
  }
}

/** Keeps a label shortened to its box until the returned function is called. */
export function keepFitted(element: Element, label: FittedLabel): () => void {
  if (typeof ResizeObserver === 'undefined') {
    return () => {}
  }
  observer ??= startObserver()
  const watching = observer
  labels.set(element, label)
  // Tells of the element once now, and again on every resize.
  watching.observe(element)
  return () => {
    labels.delete(element)
    watching.unobserve(element)
  }
}
