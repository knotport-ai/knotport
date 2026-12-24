// A synchronous picture of a card or row, painted from its laid-out DOM into a CPU-backed canvas: its
// fills, borders, rings, text, icons and images, in the theme's own computed colours. No screen
// capture and no GPU readback, so the exit's first frame is drawn in the same task as the click.
import { paintSvg } from './card-snapshot-svg'
import { paintTextNode } from './card-snapshot-text'
import { colorAlpha, context2d, makeCanvas, roundRectPath } from './exit-math'

export type CardSnapshot = {
  canvas: HTMLCanvasElement
  /** RGBA at device pixels, read once from the CPU canvas. */
  pixels: Uint8ClampedArray
  /** CSS pixels. */
  w: number
  h: number
  /** Device pixels per CSS pixel. */
  scale: number
  /** The card's corner radius, for its shadow and the residue it leaves. */
  radius: number
  /** The card's own outer shadows, drawn by the effect so they fade with it. */
  shadows: readonly BoxShadow[]
}

export type BoxShadow = { x: number; y: number; blur: number; spread: number; color: string }

/** Elements marked this way (hover actions, checkboxes) are left out of the picture. */
export const SNAPSHOT_SKIP_ATTR = 'data-exit-snapshot'

type Ctx = CanvasRenderingContext2D

function radii(style: CSSStyleDeclaration): number {
  return Number.parseFloat(style.borderTopLeftRadius) || 0
}

/** Outer shadows from a computed box-shadow list such as `rgba(0, 0, 0, 0.05) 0px 1px 2px 0px`. */
export function parseBoxShadows(value: string): BoxShadow[] {
  if (!value || value === 'none') {
    return []
  }
  const parts = value.split(/,(?![^(]*\))/)
  const out: BoxShadow[] = []
  for (const part of parts) {
    if (/\binset\b/.test(part)) {
      continue
    }
    const color = part.match(/(rgba?|oklch|oklab|lab|lch|hsla?|color)\([^)]*\)|#[0-9a-f]+/i)?.[0]
    const lengths = part
      .replace(color ?? '', '')
      .trim()
      .split(/\s+/)
      .map((v) => Number.parseFloat(v))
      .filter((v) => !Number.isNaN(v))
    if (!color || lengths.length < 2) {
      continue
    }
    out.push({
      x: lengths[0],
      y: lengths[1],
      blur: lengths[2] ?? 0,
      spread: lengths[3] ?? 0,
      color
    })
  }
  return out
}

function transparent(color: string): boolean {
  return colorAlpha(color) < 0.004
}

/** Inner rings (Tailwind `ring`): zero-blur shadows drawn as a band around the box. */
function paintRings(ctx: Ctx, rect: DOMRect, radius: number, shadows: readonly BoxShadow[]): void {
  for (const ring of shadows) {
    if (ring.blur > 0 || ring.spread <= 0 || transparent(ring.color)) {
      continue
    }
    const s = ring.spread
    ctx.beginPath()
    ctx.roundRect(rect.left - s, rect.top - s, rect.width + 2 * s, rect.height + 2 * s, radius + s)
    ctx.roundRect(rect.left, rect.top, rect.width, rect.height, radius)
    ctx.fillStyle = ring.color
    ctx.fill('evenodd')
  }
}

function paintBox(ctx: Ctx, el: Element, style: CSSStyleDeclaration, root: boolean): void {
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    return
  }
  const radius = radii(style)
  if (!root) {
    paintRings(ctx, rect, radius, parseBoxShadows(style.boxShadow))
  }
  if (!transparent(style.backgroundColor)) {
    roundRectPath(ctx, rect.left, rect.top, rect.width, rect.height, radius)
    ctx.fillStyle = style.backgroundColor
    ctx.fill()
  }
  const sides = BORDER_SIDES.map((side) => borderSide(style, side))
  const [top] = sides
  if (sides.every((side) => side.width === top.width && side.color === top.color)) {
    if (top.width > 0) {
      const b = top.width
      roundRectPath(
        ctx,
        rect.left + b / 2,
        rect.top + b / 2,
        rect.width - b,
        rect.height - b,
        Math.max(0, radius - b / 2)
      )
      ctx.strokeStyle = top.color
      ctx.lineWidth = b
      ctx.stroke()
    }
    return
  }
  // Single sides, like a list row's bottom divider: square bands along each edge.
  const [, right, bottom, left] = sides
  const bands: [BorderSide, number, number, number, number][] = [
    [top, rect.left, rect.top, rect.width, top.width],
    [right, rect.right - right.width, rect.top, right.width, rect.height],
    [bottom, rect.left, rect.bottom - bottom.width, rect.width, bottom.width],
    [left, rect.left, rect.top, left.width, rect.height]
  ]
  for (const [side, x, y, w, h] of bands) {
    if (side.width > 0) {
      ctx.fillStyle = side.color
      ctx.fillRect(x, y, w, h)
    }
  }
}

const BORDER_SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const
type BorderSide = { width: number; color: string }

function borderSide(style: CSSStyleDeclaration, side: (typeof BORDER_SIDES)[number]): BorderSide {
  const width = Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0
  const color = style.getPropertyValue(`border-${side.toLowerCase()}-color`)
  const visible = style.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none'
  return visible && width > 0 && !transparent(color) ? { width, color } : { width: 0, color: '' }
}

function clipsChildren(style: CSSStyleDeclaration): boolean {
  return style.overflowX !== 'visible' || style.overflowY !== 'visible'
}

type PaintOptions = { images: boolean }

function paintImage(ctx: Ctx, img: HTMLImageElement, style: CSSStyleDeclaration): void {
  const rect = img.getBoundingClientRect()
  ctx.save()
  roundRectPath(ctx, rect.left, rect.top, rect.width, rect.height, radii(style))
  ctx.clip()
  ctx.drawImage(img, rect.left, rect.top, rect.width, rect.height)
  ctx.restore()
}

function paintElement(
  ctx: Ctx,
  el: Element,
  alpha: number,
  root: boolean,
  options: PaintOptions
): void {
  if (!root && el.hasAttribute(SNAPSHOT_SKIP_ATTR)) {
    return
  }
  const style = getComputedStyle(el)
  if (style.display === 'none') {
    return
  }
  const ownAlpha = root ? alpha : alpha * (Number.parseFloat(style.opacity) || 0)
  if (ownAlpha <= 0.01) {
    return
  }
  const visible = style.visibility !== 'hidden' && style.visibility !== 'collapse'
  if (!visible) {
    return
  }
  ctx.globalAlpha = ownAlpha
  if (el instanceof SVGSVGElement) {
    paintSvg(ctx, el, ownAlpha)
    return
  }
  paintBox(ctx, el, style, root)
  if (el instanceof HTMLImageElement) {
    if (options.images && el.complete && el.naturalWidth > 0) {
      paintImage(ctx, el, style)
    }
    return
  }
  const clip = clipsChildren(style)
  if (clip) {
    const rect = el.getBoundingClientRect()
    ctx.save()
    roundRectPath(ctx, rect.left, rect.top, rect.width, rect.height, radii(style))
    ctx.clip()
  }
  for (const child of el.childNodes) {
    if (child instanceof Text) {
      ctx.globalAlpha = ownAlpha
      paintTextNode(ctx, child, style)
    } else if (child instanceof Element) {
      paintElement(ctx, child, ownAlpha, false, options)
    }
  }
  if (clip) {
    ctx.restore()
  }
}

/**
 * Canvas text takes its font smoothing from the canvas's own style, and only while the canvas is in
 * the document: detached, it paints about a sixth heavier than the card's antialiased text. So the
 * canvas sits off screen, with the card's smoothing, for as long as it is painted.
 */
function attachForText(canvas: HTMLCanvasElement, root: HTMLElement): void {
  const smoothing = getComputedStyle(root).getPropertyValue('-webkit-font-smoothing') || 'auto'
  canvas.style.cssText = `position:fixed;left:-100000px;top:0;width:0;height:0;visibility:hidden;pointer-events:none;-webkit-font-smoothing:${smoothing}`
  document.body.appendChild(canvas)
}

function paintInto(root: HTMLElement, rect: DOMRect, scale: number, options: PaintOptions) {
  const canvas = makeCanvas(Math.ceil(rect.width * scale), Math.ceil(rect.height * scale), true)
  const ctx = context2d(canvas)
  attachForText(canvas, root)
  try {
    ctx.setTransform(scale, 0, 0, scale, -rect.left * scale, -rect.top * scale)
    paintElement(ctx, root, 1, true, options)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  } finally {
    canvas.remove()
    canvas.removeAttribute('style')
  }
  return { canvas, ctx }
}

export function snapshotCard(root: HTMLElement, scale: number): CardSnapshot {
  const rect = root.getBoundingClientRect()
  const style = getComputedStyle(root)
  let painted = paintInto(root, rect, scale, { images: true })
  let pixels: Uint8ClampedArray
  try {
    pixels = painted.ctx.getImageData(0, 0, painted.canvas.width, painted.canvas.height).data
  } catch {
    // A cross-origin avatar taints the canvas; paint again without images.
    painted = paintInto(root, rect, scale, { images: false })
    pixels = painted.ctx.getImageData(0, 0, painted.canvas.width, painted.canvas.height).data
  }
  return {
    canvas: painted.canvas,
    pixels,
    w: rect.width,
    h: rect.height,
    scale,
    radius: radii(style),
    shadows: parseBoxShadows(style.boxShadow)
  }
}
