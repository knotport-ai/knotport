// Turns a message bubble into quiet, surface-tinted motes and draws them for a quarter of a second.
import {
  VAPOR_LIFETIME_MS,
  VAPOR_MAX_MOTES,
  VAPOR_MAX_PICTURE_MOTES
} from './transcript-exit-timing'

export type Box = { left: number; top: number; width: number; height: number }

type Rgb = readonly [number, number, number]

/** One pixel per mote cell, read before the bubble leaves the document. */
export type BubbleSample = {
  columns: number
  rows: number
  pixels: Uint8ClampedArray
  hasPicture: boolean
}

type Mote = {
  x: number
  y: number
  color: string
  alpha: number
  delay: number
  life: number
  dx: number
  dy: number
  phase: number
}

const CELL_PX = 2.4
const MAX_STYLED_ELEMENTS = 240
const MAX_TEXT_NODES = 240
const SWEEP_MS = 110
const SWEEP_LEAD_MS = 0.19 * SWEEP_MS
const SWEEP_RUN_MS = 0.62 * SWEEP_MS

/** Room around the bubble for motes that drift past its edges. */
export const VAPOR_MARGIN_PX = 24

function overlaps(rect: Box, area: Box): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left < area.left + area.width &&
    rect.left + rect.width > area.left &&
    rect.top < area.top + area.height &&
    rect.top + rect.height > area.top
  )
}

function drawPicture(
  context: CanvasRenderingContext2D,
  picture: HTMLImageElement | HTMLCanvasElement,
  rect: Box
): boolean {
  const [width, height] =
    picture instanceof HTMLImageElement
      ? [picture.complete ? picture.naturalWidth : 0, picture.naturalHeight]
      : [picture.width, picture.height]
  if (width <= 0 || height <= 0) {
    return false
  }
  const scale = Math.max(rect.width / width, rect.height / height)
  const sourceWidth = rect.width / scale
  const sourceHeight = rect.height / scale
  context.drawImage(
    picture,
    (width - sourceWidth) / 2,
    (height - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    rect.left,
    rect.top,
    rect.width,
    rect.height
  )
  return true
}

function drawText(context: CanvasRenderingContext2D, root: HTMLElement, area: Box): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  // A mote is wider than a letter stroke, so a line of text only needs its ink color and extent.
  context.globalAlpha = 0.38
  for (let count = 0; count < MAX_TEXT_NODES && walker.nextNode(); count += 1) {
    const node = walker.currentNode
    if (!node.textContent?.trim() || !node.parentElement) {
      continue
    }
    range.selectNodeContents(node)
    context.fillStyle = getComputedStyle(node.parentElement).color
    for (const line of range.getClientRects()) {
      if (overlaps(line, area)) {
        context.fillRect(line.left, line.top + line.height * 0.3, line.width, line.height * 0.42)
      }
    }
  }
  context.globalAlpha = 1
}

/** Reads the colors of the part of a bubble inside `area`, or null when they cannot be read. */
export function sampleBubble(bubble: HTMLElement, area: Box): BubbleSample | null {
  const columns = Math.ceil(area.width / CELL_PX)
  const rows = Math.ceil(area.height / CELL_PX)
  if (columns <= 0 || rows <= 0) {
    return null
  }
  const canvas = document.createElement('canvas')
  canvas.width = columns
  canvas.height = rows
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    return null
  }
  context.scale(1 / CELL_PX, 1 / CELL_PX)
  context.translate(-area.left, -area.top)
  let hasPicture = false
  const elements = [bubble, ...bubble.querySelectorAll<HTMLElement>('*')]
  for (const element of elements.slice(0, MAX_STYLED_ELEMENTS)) {
    const rect = element.getBoundingClientRect()
    if (!overlaps(rect, area)) {
      continue
    }
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.opacity === '0') {
      continue
    }
    context.save()
    context.beginPath()
    context.roundRect(
      rect.left,
      rect.top,
      rect.width,
      rect.height,
      Number.parseFloat(style.borderTopLeftRadius) || 0
    )
    context.fillStyle = 'transparent'
    context.fillStyle = style.backgroundColor
    context.fill()
    if (element instanceof HTMLImageElement || element instanceof HTMLCanvasElement) {
      context.clip()
      const drawn = drawPicture(context, element, rect)
      hasPicture ||= drawn && element instanceof HTMLImageElement
    }
    context.restore()
  }
  drawText(context, bubble, area)
  try {
    const { data } = context.getImageData(0, 0, columns, rows)
    return { columns, rows, pixels: data, hasPicture }
  } catch {
    // A picture from another origin keeps its pixels private.
    return null
  }
}

/** Resolves any CSS color to sRGB. */
export function readColor(color: string): Rgb | null {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    return null
  }
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data
  return alpha > 0 ? [red, green, blue] : null
}

function averageColor(pixels: Uint8ClampedArray): Rgb {
  const sum = [0, 0, 0]
  let count = 0
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3]! >= 40) {
      sum[0]! += pixels[index]!
      sum[1]! += pixels[index + 1]!
      sum[2]! += pixels[index + 2]!
      count += 1
    }
  }
  const total = Math.max(1, count)
  return [sum[0]! / total, sum[1]! / total, sum[2]! / total]
}

/** `budget` is this bubble's share when several dissolve together. */
export function buildMotes(
  sample: BubbleSample,
  { mine, surface, share = 1 }: { mine: boolean; surface: Rgb | null; share?: number },
  random: () => number = Math.random
): Mote[] {
  const { columns, rows, pixels, hasPicture } = sample
  let filled = 0
  for (let index = 3; index < pixels.length; index += 4) {
    filled += pixels[index]! >= 40 ? 1 : 0
  }
  const budget = Math.floor((hasPicture ? VAPOR_MAX_PICTURE_MOTES : VAPOR_MAX_MOTES) * share)
  const keep = filled > budget ? budget / filled : 1
  const tint = (hasPicture && surface) || averageColor(pixels)
  // A bright photo takes more of the bubble's own surface, so it leaves as quietly as text does.
  const mix = hasPicture ? 0.66 : 0.7
  const strength = hasPicture ? 0.58 : 0.92
  const direction = mine ? 1 : -1
  const motes: Mote[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = (row * columns + column) * 4
      const alpha = pixels[index + 3]!
      if (alpha < 40 || motes.length >= budget || (keep < 1 && random() > keep)) {
        continue
      }
      const channel = (offset: 0 | 1 | 2): number => {
        const own = pixels[index + offset]!
        return Math.round(own + (tint[offset] - own) * mix)
      }
      const across = (column + 0.5) / columns
      const sweep = mine ? across : 1 - across
      motes.push({
        x: (column + 0.5) * CELL_PX,
        y: (row + 0.5) * CELL_PX,
        color: `rgb(${channel(0)} ${channel(1)} ${channel(2)})`,
        alpha: (alpha / 255) * strength,
        delay: SWEEP_MS * (0.62 * sweep + 0.12 * (1 - (row + 0.5) / rows) + 0.26 * random()),
        life: 108 + 27 * random(),
        dx: direction * (3 + 9 * random()) + (random() - 0.5) * 5,
        dy: -(5 + 12 * random()),
        phase: random() * Math.PI * 2
      })
    }
  }
  return motes
}

/** Draws the motes that have lifted off by `elapsed`. A mote at rest is still part of the bubble. */
export function drawMotes(
  context: CanvasRenderingContext2D,
  motes: readonly Mote[],
  elapsed: number
): void {
  for (const mote of motes) {
    const progress = (elapsed - mote.delay) / mote.life
    if (progress <= 0 || progress >= 1) {
      continue
    }
    const eased = 1 - (1 - progress) ** 3
    const size = CELL_PX * (1.04 - 0.62 * progress)
    context.globalAlpha = mote.alpha * (1 - progress) ** 1.7
    context.fillStyle = mote.color
    context.fillRect(
      mote.x + mote.dx * eased + Math.sin(mote.phase + progress * 5) * 1.2 * progress - size / 2,
      mote.y + mote.dy * eased - size / 2,
      size,
      size
    )
  }
  context.globalAlpha = 1
}

/** The mask that erases the bubble where its motes lift off, or null once nothing is left of it. */
export function wipeMask(elapsed: number, mine: boolean): string | null {
  const front = (elapsed - SWEEP_LEAD_MS) / SWEEP_RUN_MS
  if (front - 0.16 >= 1) {
    return null
  }
  const from = Math.min(1, Math.max(0, front - 0.16)) * 100
  const to = Math.min(1, Math.max(0, front + 0.2)) * 100
  return `linear-gradient(to ${mine ? 'right' : 'left'}, transparent ${from.toFixed(2)}%, #000 ${to.toFixed(2)}%)`
}

/** Runs the dissolve on its own temporary canvas, then calls `onDone` once. */
export function playVapor(
  host: HTMLElement,
  bubble: HTMLElement,
  motes: readonly Mote[],
  { box, mine, onDone }: { box: Box; mine: boolean; onDone: () => void }
): () => void {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  const ratio = window.devicePixelRatio || 1
  const width = box.width + VAPOR_MARGIN_PX * 2
  const height = box.height + VAPOR_MARGIN_PX * 2
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  canvas.style.cssText = `position:absolute;left:${box.left - VAPOR_MARGIN_PX}px;top:${box.top - VAPOR_MARGIN_PX}px;width:${width}px;height:${height}px;max-width:none`
  host.append(canvas)
  let frame = 0
  let started: number | null = null
  const step = (now: number): void => {
    // Counting from the first drawn frame keeps a slow commit from swallowing the start.
    started ??= now
    const elapsed = now - started
    if (elapsed >= VAPOR_LIFETIME_MS) {
      onDone()
      return
    }
    const mask = wipeMask(elapsed, mine)
    bubble.style.maskImage = mask ?? ''
    bubble.style.visibility = mask === null ? 'hidden' : ''
    if (context) {
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      context.translate(VAPOR_MARGIN_PX, VAPOR_MARGIN_PX)
      drawMotes(context, motes, elapsed)
    }
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
  return () => {
    cancelAnimationFrame(frame)
    canvas.width = 0
    canvas.height = 0
    canvas.remove()
  }
}
