// What fire does to the cards beside it: a warm rim on the side facing the heat (painted on the
// overlay) and a faint heat haze. The haze is the live card itself through an SVG displacement
// filter, so it stays clickable and hoverable; the filter exists only while a card shimmers.
import { clamp, context2d, makeCanvas, roundRectPath } from './exit-math'
import type { ExitRect, NeighborMods } from './exit-fx-base'
import type { TrackedCard } from './exit-reflow'

const SVG_NS = 'http://www.w3.org/2000/svg'
/** The wave repeats every 80 px, so scrolling the map by its period is seamless. */
const WAVE_PERIOD = 80
const WAVE_SPEED_PX_PER_MS = 0.06

export function drawRim(
  ctx: CanvasRenderingContext2D,
  rect: ExitRect,
  radius: number,
  rim: NeighborMods['rims'][number],
  dark: boolean
): void {
  const I = clamp(rim.intensity)
  if (I < 0.01) {
    return
  }
  const { x, y, w, h } = rect
  ctx.save()
  roundRectPath(ctx, x, y, w, h, radius)
  ctx.clip()
  const depth = 34
  const g =
    rim.side === 'bottom'
      ? ctx.createLinearGradient(0, y + h, 0, y + h - depth)
      : rim.side === 'top'
        ? ctx.createLinearGradient(0, y, 0, y + depth)
        : rim.side === 'left'
          ? ctx.createLinearGradient(x, 0, x + depth * 1.2, 0)
          : ctx.createLinearGradient(x + w, 0, x + w - depth * 1.2, 0)
  if (dark) {
    ctx.globalCompositeOperation = 'lighter'
    g.addColorStop(0, `rgba(255,140,60,${0.5 * I})`)
    g.addColorStop(0.35, `rgba(255,110,40,${0.2 * I})`)
    g.addColorStop(1, 'rgba(255,90,30,0)')
  } else {
    g.addColorStop(0, `rgba(255,150,70,${0.42 * I})`)
    g.addColorStop(0.4, `rgba(255,170,100,${0.16 * I})`)
    g.addColorStop(1, 'rgba(255,190,130,0)')
  }
  ctx.fillStyle = g
  ctx.fillRect(x, y, w, h)
  // A crisp highlight along the facing edge.
  ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
  ctx.strokeStyle = dark ? `rgba(255,170,90,${0.75 * I})` : `rgba(255,140,60,${0.55 * I})`
  ctx.lineWidth = 1.6
  ctx.beginPath()
  if (rim.side === 'bottom') {
    ctx.moveTo(x + 6, y + h - 0.6)
    ctx.lineTo(x + w - 6, y + h - 0.6)
  } else if (rim.side === 'top') {
    ctx.moveTo(x + 6, y + 0.6)
    ctx.lineTo(x + w - 6, y + 0.6)
  } else if (rim.side === 'left') {
    ctx.moveTo(x + 0.6, y + 6)
    ctx.lineTo(x + 0.6, y + h - 6)
  } else {
    ctx.moveTo(x + w - 0.6, y + 6)
    ctx.lineTo(x + w - 0.6, y + h - 6)
  }
  ctx.stroke()
  ctx.restore()
}

let waveUrl: string | null = null

/** Horizontal displacement by height: three commensurate sines, so the map tiles every period. */
function waveMap(): string {
  if (!waveUrl) {
    const h = WAVE_PERIOD * 4
    const canvas = makeCanvas(2, h)
    const ctx = context2d(canvas)
    const img = ctx.createImageData(2, h)
    const k = (2 * Math.PI) / WAVE_PERIOD
    for (let y = 0; y < h; y++) {
      // 20, 13 and 40 px waves: text wobbles in the heat instead of tearing line by line.
      const v =
        0.5 * Math.sin(4 * k * y) +
        0.3 * Math.sin(6 * k * y + 1.3) +
        0.2 * Math.sin(2 * k * y + 0.7)
      for (let x = 0; x < 2; x++) {
        const j = (y * 2 + x) * 4
        img.data[j] = 128 + 127 * v
        img.data[j + 1] = 128
        img.data[j + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
    waveUrl = canvas.toDataURL()
  }
  return waveUrl
}

/** How strongly each height is displaced: strongest at the edge facing the heat, cubic falloff. */
function maskMap(height: number, top: boolean): string {
  const h = Math.max(4, Math.round(height))
  const canvas = makeCanvas(2, h)
  const ctx = context2d(canvas)
  const img = ctx.createImageData(2, h)
  for (let y = 0; y < h; y++) {
    const f = top ? 1 - y / h : y / h
    const v = Math.round(255 * (0.12 + 0.88 * f * f * f))
    for (let x = 0; x < 2; x++) {
      const j = (y * 2 + x) * 4
      img.data[j] = v
      img.data[j + 1] = v
      img.data[j + 2] = v
      img.data[j + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

type Haze = {
  filter: SVGFilterElement
  wave: SVGFEImageElement
  map: SVGFEDisplacementMapElement
  key: string
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name)
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value)
  }
  return el
}

export class HeatHaze {
  private host: SVGSVGElement | null = null
  private readonly hazes = new Map<TrackedCard, Haze>()
  private counter = 0

  private filterFor(card: TrackedCard): Haze {
    const w = card.rect.width
    const h = card.rect.height
    const key = `${Math.round(w)}x${Math.round(h)}:${card.shimmerTop ? 't' : 'b'}`
    const known = this.hazes.get(card)
    if (known && known.key === key) {
      return known
    }
    known?.filter.remove()
    if (!this.host) {
      this.host = svgEl('svg', { width: '0', height: '0', 'aria-hidden': 'true' })
      this.host.style.position = 'fixed'
      this.host.style.pointerEvents = 'none'
      document.body.appendChild(this.host)
    }
    const id = `knotport-exit-haze-${++this.counter}`
    const filter = svgEl('filter', {
      id,
      x: '-0.05',
      y: '-0.1',
      width: '1.1',
      height: '1.2',
      'color-interpolation-filters': 'sRGB'
    })
    const wave = svgEl('feImage', {
      href: waveMap(),
      x: '0',
      y: '0',
      width: String(w),
      height: String(WAVE_PERIOD * 4),
      preserveAspectRatio: 'none',
      result: 'wave'
    })
    const mask = svgEl('feImage', {
      href: maskMap(h, card.shimmerTop),
      x: '0',
      y: '0',
      width: String(w),
      height: String(h),
      preserveAspectRatio: 'none',
      result: 'mask'
    })
    const combine = svgEl('feComposite', {
      in: 'wave',
      in2: 'mask',
      operator: 'arithmetic',
      k1: '1',
      k2: '0',
      k3: '-0.5',
      k4: '0.5',
      result: 'field'
    })
    const map = svgEl('feDisplacementMap', {
      in: 'SourceGraphic',
      in2: 'field',
      scale: '0',
      xChannelSelector: 'R',
      yChannelSelector: 'G'
    })
    filter.append(wave, mask, combine, map)
    this.host.appendChild(filter)
    const haze = { filter, wave, map, key }
    this.hazes.set(card, haze)
    card.el.style.filter = `url(#${id})`
    return haze
  }

  /** Write phase: cards shimmering this frame get their filter's strength; the rest lose it. */
  apply(cards: ReadonlySet<TrackedCard>, now: number): void {
    const phase = (now * WAVE_SPEED_PX_PER_MS) % WAVE_PERIOD
    for (const card of cards) {
      if (card.shimmer > 0.04 && card.el.isConnected) {
        const haze = this.filterFor(card)
        haze.map.setAttribute('scale', (card.shimmer * 2).toFixed(2))
        haze.wave.setAttribute('y', (-WAVE_PERIOD + phase).toFixed(2))
      } else {
        this.drop(card)
      }
    }
    for (const card of this.hazes.keys()) {
      if (!cards.has(card) || !card.el.isConnected) {
        this.drop(card)
      }
    }
  }

  private drop(card: TrackedCard): void {
    const haze = this.hazes.get(card)
    if (!haze) {
      return
    }
    haze.filter.remove()
    card.el.style.filter = ''
    this.hazes.delete(card)
  }

  clear(): void {
    for (const card of this.hazes.keys()) {
      this.drop(card)
    }
    this.host?.remove()
    this.host = null
  }
}
