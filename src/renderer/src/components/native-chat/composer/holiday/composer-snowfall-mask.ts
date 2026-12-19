/** A box in viewport pixels, as `getBoundingClientRect` reports it. */
export type SnowfallBox = { left: number; top: number; width: number; height: number }

/** Clear space kept round each label, so no flake comes close enough to read as punctuation. */
export const SNOWFALL_HOLE_PAD = 5
/** The soft edge past that clear space, so a flake fades out rather than being cut in two. */
export const SNOWFALL_HOLE_FEATHER = 1.5

const round = (value: number): number => Math.round(value * 2) / 2

/**
 * A mask for the snowfall that keeps it off the context row's labels and icons: opaque across the
 * strip, with a feathered hole round each label, so a flake passes behind a label instead of
 * showing between its letters. Measured boxes in, a CSS `url()` out, or null when there is
 * nothing to clear. It only removes snow, so it works on any pane color or theme image.
 */
export function snowfallMask(strip: SnowfallBox, labels: readonly SnowfallBox[]): string | null {
  const width = round(strip.width)
  const height = round(strip.height)
  if (width <= 0 || height <= 0) {
    return null
  }
  const holes = labels
    .filter((label) => label.width > 0 && label.height > 0)
    .map((label) => ({
      x: round(label.left - strip.left - SNOWFALL_HOLE_PAD),
      y: round(label.top - strip.top - SNOWFALL_HOLE_PAD),
      width: round(label.width + SNOWFALL_HOLE_PAD * 2),
      height: round(label.height + SNOWFALL_HOLE_PAD * 2)
    }))
    .filter(
      (hole) =>
        hole.x < width && hole.y < height && hole.x + hole.width > 0 && hole.y + hole.height > 0
    )
  if (holes.length === 0) {
    return null
  }
  const cutouts = holes
    .map(
      (hole) =>
        `<rect x='${hole.x}' y='${hole.y}' width='${hole.width}' height='${hole.height}' rx='4'/>`
    )
    .join('')
  // White keeps the snow and the blurred black labels clear it; overlapping holes stay clear.
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' ` +
    `viewBox='0 0 ${width} ${height}' preserveAspectRatio='none'>` +
    `<defs><filter id='f' x='-50%' y='-50%' width='200%' height='200%'>` +
    `<feGaussianBlur stdDeviation='${SNOWFALL_HOLE_FEATHER}'/></filter>` +
    `<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${width}' height='${height}'>` +
    `<rect width='${width}' height='${height}' fill='white'/>` +
    `<g filter='url(#f)' fill='black'>${cutouts}</g></mask></defs>` +
    `<rect width='${width}' height='${height}' mask='url(#m)'/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** Every label and icon in a context row: the elements that hold its text, and its icons. */
export function rowLabelBoxes(row: Element): DOMRect[] {
  const boxes: DOMRect[] = []
  for (const element of Array.from(row.querySelectorAll('*'))) {
    const isLabel =
      element.tagName.toLowerCase() === 'svg' ||
      Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
      )
    if (isLabel) {
      const box = element.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) {
        boxes.push(box)
      }
    }
  }
  return boxes
}
