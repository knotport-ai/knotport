// Paints an inline SVG icon synchronously: each shape becomes a Path2D under the shape's own
// transform to the icon's box, filled and stroked with its computed paint (currentColor resolved).

type Ctx = CanvasRenderingContext2D

function numberAttr(el: Element, name: string): number {
  return Number.parseFloat(el.getAttribute(name) ?? '0') || 0
}

function pointsPath(el: Element, close: boolean): Path2D {
  const values = (el.getAttribute('points') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const path = new Path2D()
  for (let i = 0; i + 1 < values.length; i += 2) {
    if (i === 0) {
      path.moveTo(values[i], values[i + 1])
    } else {
      path.lineTo(values[i], values[i + 1])
    }
  }
  if (close) {
    path.closePath()
  }
  return path
}

function shapePath(el: Element): Path2D | null {
  switch (el.tagName.toLowerCase()) {
    case 'path': {
      const d = el.getAttribute('d')
      return d ? new Path2D(d) : null
    }
    case 'circle': {
      const path = new Path2D()
      path.arc(numberAttr(el, 'cx'), numberAttr(el, 'cy'), numberAttr(el, 'r'), 0, Math.PI * 2)
      return path
    }
    case 'ellipse': {
      const path = new Path2D()
      path.ellipse(
        numberAttr(el, 'cx'),
        numberAttr(el, 'cy'),
        numberAttr(el, 'rx'),
        numberAttr(el, 'ry'),
        0,
        0,
        Math.PI * 2
      )
      return path
    }
    case 'rect': {
      const path = new Path2D()
      const rx = numberAttr(el, 'rx') || numberAttr(el, 'ry')
      path.roundRect(
        numberAttr(el, 'x'),
        numberAttr(el, 'y'),
        numberAttr(el, 'width'),
        numberAttr(el, 'height'),
        rx
      )
      return path
    }
    case 'line': {
      const path = new Path2D()
      path.moveTo(numberAttr(el, 'x1'), numberAttr(el, 'y1'))
      path.lineTo(numberAttr(el, 'x2'), numberAttr(el, 'y2'))
      return path
    }
    case 'polyline':
      return pointsPath(el, false)
    case 'polygon':
      return pointsPath(el, true)
    default:
      return null
  }
}

const SHAPES = 'path,circle,ellipse,rect,line,polyline,polygon'

function paintable(value: string): boolean {
  return value !== 'none' && !value.startsWith('url(') && value !== 'transparent'
}

function opacityUpTo(el: Element, svg: SVGSVGElement): number {
  let alpha = 1
  for (let node: Element | null = el; node && node !== svg; node = node.parentElement) {
    alpha *= Number.parseFloat(getComputedStyle(node).opacity) || 0
  }
  return alpha
}

export function paintSvg(ctx: Ctx, svg: SVGSVGElement, alpha: number): void {
  const box = svg.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) {
    return
  }
  for (const shape of svg.querySelectorAll<SVGGraphicsElement>(SHAPES)) {
    if (shape.closest('defs,clipPath,mask,symbol,pattern')) {
      continue
    }
    const style = getComputedStyle(shape)
    if (style.display === 'none' || style.visibility === 'hidden') {
      continue
    }
    const path = shapePath(shape)
    const m = shape.getCTM()
    if (!path || !m) {
      continue
    }
    const shapeAlpha = alpha * opacityUpTo(shape, svg)
    ctx.save()
    ctx.translate(box.left, box.top)
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f)
    if (paintable(style.fill) && shape.tagName.toLowerCase() !== 'line') {
      ctx.globalAlpha = shapeAlpha * (Number.parseFloat(style.fillOpacity) || 0)
      ctx.fillStyle = style.fill
      ctx.fill(path, style.fillRule === 'evenodd' ? 'evenodd' : 'nonzero')
    }
    const width = Number.parseFloat(style.strokeWidth)
    if (paintable(style.stroke) && width > 0) {
      ctx.globalAlpha = shapeAlpha * (Number.parseFloat(style.strokeOpacity) || 0)
      ctx.strokeStyle = style.stroke
      ctx.lineWidth = width
      ctx.lineCap =
        style.strokeLinecap === 'round' || style.strokeLinecap === 'square'
          ? style.strokeLinecap
          : 'butt'
      ctx.lineJoin =
        style.strokeLinejoin === 'round' || style.strokeLinejoin === 'bevel'
          ? style.strokeLinejoin
          : 'miter'
      const dashes =
        style.strokeDasharray && style.strokeDasharray !== 'none'
          ? style.strokeDasharray.split(/[\s,]+/).map((part) => Number.parseFloat(part) || 0)
          : []
      ctx.setLineDash(dashes)
      ctx.lineDashOffset = Number.parseFloat(style.strokeDashoffset) || 0
      ctx.stroke(path)
      ctx.setLineDash([])
    }
    ctx.restore()
  }
}
