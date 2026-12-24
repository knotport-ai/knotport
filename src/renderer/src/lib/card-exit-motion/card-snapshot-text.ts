// Paints one text node where the browser laid it out: line by line from its client rects, with the
// ellipsis a truncated line or a clamped block shows.

type Ctx = CanvasRenderingContext2D

type Line = { left: number; top: number; height: number; start: number; end: number }

const ELLIPSIS = '\u2026'

function fontOf(style: CSSStyleDeclaration): string {
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
}

/** Distinct line boxes of a text node, top to bottom. */
function lineRects(range: Range): DOMRect[] {
  const out: DOMRect[] = []
  for (const rect of range.getClientRects()) {
    if (rect.width <= 0 || rect.height <= 0) {
      continue
    }
    const same = out.find((line) => Math.abs(line.top - rect.top) < rect.height / 2)
    if (same) {
      continue
    }
    out.push(rect)
  }
  return out.sort((a, b) => a.top - b.top)
}

/** The first offset whose character sits on or below `top`, by binary search over single characters. */
function firstOffsetAtOrBelow(node: Text, range: Range, from: number, top: number): number {
  let lo = from
  let hi = node.data.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    range.setStart(node, mid)
    range.setEnd(node, mid + 1)
    const rect = range.getBoundingClientRect()
    if (rect.height > 0 && rect.top >= top - 0.5) {
      hi = mid
    } else {
      lo = mid + 1
    }
  }
  return lo
}

/** Where the line's first visible character starts: collapsed white space draws nothing. */
function visibleStart(node: Text, range: Range, start: number, end: number): number | null {
  let k = start
  while (k < end && /\s/.test(node.data[k] ?? '')) {
    k++
  }
  if (k >= end) {
    return null
  }
  range.setStart(node, k)
  range.setEnd(node, k + 1)
  return range.getBoundingClientRect().left
}

function linesOf(node: Text, preserve: boolean): Line[] {
  const range = document.createRange()
  range.selectNodeContents(node)
  const rects = lineRects(range)
  const lines: Line[] = []
  let start = 0
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]
    const next = rects[i + 1]
    const end = next ? firstOffsetAtOrBelow(node, range, start, next.top) : node.data.length
    const left = preserve ? rect.left : visibleStart(node, range, start, end)
    if (left !== null) {
      lines.push({ left, top: rect.top, height: rect.height, start, end })
    }
    start = end
  }
  return lines
}

function fitWithEllipsis(ctx: Ctx, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text
  }
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ctx.measureText(text.slice(0, mid).trimEnd() + ELLIPSIS).width <= maxWidth) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return text.slice(0, lo).trimEnd() + ELLIPSIS
}

function contentRight(el: Element): number {
  const rect = el.getBoundingClientRect()
  const style = getComputedStyle(el)
  return (
    rect.right - Number.parseFloat(style.paddingRight) - Number.parseFloat(style.borderRightWidth)
  )
}

/** The block that truncates or clamps this text, if any. */
function truncation(parent: Element): { el: Element; clamp: boolean } | null {
  for (let el: Element | null = parent; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (style.webkitLineClamp && style.webkitLineClamp !== 'none') {
      return { el, clamp: true }
    }
    if (style.textOverflow === 'ellipsis' && style.overflowX !== 'visible') {
      return { el, clamp: false }
    }
    if (style.display !== 'inline' && style.display !== 'contents') {
      return null
    }
  }
  return null
}

export function paintTextNode(ctx: Ctx, node: Text, style: CSSStyleDeclaration): void {
  const raw = node.data
  if (!raw.trim()) {
    return
  }
  const parent = node.parentElement
  if (!parent) {
    return
  }
  const preserve = style.whiteSpace.startsWith('pre') || style.whiteSpace === 'break-spaces'
  const lines = linesOf(node, preserve)
  if (!lines.length) {
    return
  }
  ctx.font = fontOf(style)
  ctx.fillStyle = style.color
  ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const cut = truncation(parent)
  const limitBottom = cut?.clamp ? cut.el.getBoundingClientRect().bottom : Infinity
  const right = cut ? contentRight(cut.el) : Infinity
  const shown = lines.filter((line) => line.top + line.height / 2 <= limitBottom)
  const clipped = shown.length < lines.length
  shown.forEach((line, index) => {
    let text = raw.slice(line.start, line.end)
    if (!preserve) {
      text = text.replace(/\s+/g, ' ').trim()
    }
    if (!text) {
      return
    }
    const metrics = ctx.measureText(text)
    const ascent = metrics.fontBoundingBoxAscent
    const descent = metrics.fontBoundingBoxDescent
    const baseline = line.top + (line.height - (ascent + descent)) / 2 + ascent
    const last = index === shown.length - 1
    if (cut && (last && clipped ? true : line.left + metrics.width > right + 0.5)) {
      text = fitWithEllipsis(ctx, last && clipped ? `${text}${ELLIPSIS}` : text, right - line.left)
    }
    ctx.fillText(text, line.left, baseline)
  })
}
