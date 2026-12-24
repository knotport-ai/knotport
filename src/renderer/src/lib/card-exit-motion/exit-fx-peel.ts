// Peel: the card lifts from the corner nearest the click like a sticker. A bend of 20 px radius
// travels across it, showing the backing (soft sage for Done), then the whole sticker rises toward the
// viewer and fades, leaving adhesive residue that fades too. Neighbours are tugged 6 px toward it.
import {
  clamp,
  context2d,
  easeInCubic,
  easeInOutSine,
  easeInQuad,
  easeOutQuad,
  lerp,
  makeCanvas,
  smooth
} from './exit-math'
import type { PeelTempo } from './exit-tempo'
import { ExitFx, type ExitFxInit } from './exit-fx-base'
import { paintPeelBacking, paintPeelResidue } from './exit-fx-peel-paper'

const BEND_RADIUS = 20
/** The lifted flap is foreshortened, not lying flat. */
const FORESHORTEN = 0.55
const TUG_PX = 6

export class PeelFx extends ExitFx {
  readonly total: number
  private readonly C: [number, number]
  private readonly d: [number, number]
  private readonly n: [number, number]
  private readonly Umax: number
  private readonly sEnd: number
  private readonly uMinWS: number
  private readonly vMinWS: number
  private readonly Wws: number
  private readonly Hws: number
  private readonly front: HTMLCanvasElement
  private readonly backC: HTMLCanvasElement
  private readonly ws: HTMLCanvasElement
  private readonly wctx: CanvasRenderingContext2D
  private readonly flap: HTMLCanvasElement
  private readonly fctx: CanvasRenderingContext2D
  private readonly residue: HTMLCanvasElement

  constructor(
    init: ExitFxInit,
    private readonly cfg: PeelTempo
  ) {
    super(init)
    this.total = cfg.total
    const { w, h, origin: o, S } = this
    const corners: [number, number][] = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h]
    ]
    let ci = 0
    let best = 1e9
    corners.forEach((c, i) => {
      const dist = Math.hypot(c[0] - o.x, c[1] - o.y)
      if (dist < best) {
        best = dist
        ci = i
      }
    })
    const C = (this.C = corners[ci])
    const far = corners[(ci + 2) % 4]
    let dx = far[0] - C[0]
    let dy = (far[1] - C[1]) * 0.6
    const dl = Math.hypot(dx, dy) || 1
    dx /= dl
    dy /= dl
    this.d = [dx, dy]
    this.n = [-dy, dx]
    const proj = corners.map((p) => [
      (p[0] - C[0]) * dx + (p[1] - C[1]) * dy,
      (p[0] - C[0]) * this.n[0] + (p[1] - C[1]) * this.n[1]
    ])
    this.Umax = Math.max(...proj.map((p) => p[0]))
    const vmin = Math.min(...proj.map((p) => p[1]))
    const vmax = Math.max(...proj.map((p) => p[1]))
    // The bend travels until the flap's tip reaches the far corner, then the sticker lifts off.
    this.sEnd = this.Umax * 0.42 + Math.PI * BEND_RADIUS * 0.5
    this.uMinWS = -BEND_RADIUS - 6
    const uMax = this.Umax + 90
    this.vMinWS = vmin - 6
    this.Wws = Math.ceil((uMax - this.uMinWS) * S)
    this.Hws = Math.ceil((vmax - vmin + 12) * S)
    const toWS = (c: CanvasRenderingContext2D) => {
      c.setTransform(S, 0, 0, S, -this.uMinWS * S, -this.vMinWS * S)
      c.transform(dx, this.n[0], dy, this.n[1], 0, 0)
      c.translate(-C[0], -C[1])
    }
    this.front = makeCanvas(this.Wws, this.Hws)
    let c = context2d(this.front)
    toWS(c)
    c.drawImage(this.bmp, 0, 0, w, h)
    const back = paintPeelBacking(this.bmp, S, this.action === 'done', this.dark)
    this.backC = makeCanvas(this.Wws, this.Hws)
    c = context2d(this.backC)
    toWS(c)
    c.drawImage(back, 0, 0, w, h)
    this.ws = makeCanvas(this.Wws, this.Hws)
    this.wctx = context2d(this.ws)
    this.flap = makeCanvas(this.Wws, this.Hws)
    this.fctx = context2d(this.flap)
    this.residue = paintPeelResidue({
      w: this.w,
      h: this.h,
      scale: this.S,
      radius: this.snap.radius,
      dark: this.dark,
      seed: this.seed,
      drag: this.d
    })
  }

  private sAt(t: number): number {
    const c = this.cfg
    if (t < c.stroke) {
      const p = t / c.stroke
      // A steady share keeps the corner moving from the first frame; the eased share pulls it through.
      const e = 0.35 * p + 0.65 * easeInOutSine(p)
      return lerp(-1, this.sEnd, e)
    }
    return this.sEnd + 22 * easeOutQuad(clamp((t - c.stroke) / c.detach))
  }

  protected override update(): void {
    const p = clamp(this.t / this.cfg.stroke)
    const tension = this.t < this.cfg.stroke ? easeInQuad(p) : 0
    const cx = this.x + this.w / 2
    const cy = this.y + this.h / 2
    for (const nb of this.neighbors) {
      const ix = nb.rect.x + nb.rect.w / 2
      const iy = nb.rect.y + nb.rect.h / 2
      const l = Math.hypot(cx - ix, cy - iy) || 1
      const f = nb.role === 'side' ? 0.6 : 1
      nb.tug(((cx - ix) / l) * TUG_PX * tension * f, ((cy - iy) / l) * TUG_PX * tension * f)
    }
  }

  override dispose(): void {
    for (const nb of this.neighbors) {
      nb.tug(0, 0)
    }
  }

  private wsToStage(ctx: CanvasRenderingContext2D): void {
    const [dx, dy] = this.d
    const [nx, ny] = this.n
    ctx.translate(this.x + this.C[0], this.y + this.C[1])
    ctx.transform(dx, dy, nx, ny, 0, 0)
  }

  override drawUnder(ctx: CanvasRenderingContext2D): void {
    const c = this.cfg
    const t = this.t
    const s = this.sAt(t)
    const fade = 1 - smooth(c.total - c.residue, c.total, t)
    if (fade <= 0) {
      return
    }
    ctx.save()
    this.wsToStage(ctx)
    const pD = clamp((t - c.stroke) / c.detach)
    ctx.beginPath()
    ctx.rect(-2000, -2000, s + (this.Umax + 40) * easeOutQuad(pD) + 2000, 4000)
    ctx.clip()
    ctx.setTransform(this.S, 0, 0, this.S, 0, 0)
    ctx.globalAlpha = fade
    ctx.drawImage(this.residue, this.x, this.y, this.w, this.h)
    ctx.restore()
  }

  /** The bend: thin columns wrapped round the radius, front side then the backing. */
  private drawBend(s: number): void {
    const { S, Hws: H, uMinWS: u0, dark } = this
    const R = BEND_RADIUS
    const w = this.wctx
    const f = this.fctx
    const X0 = Math.max(0, Math.round((s - u0) * S))
    const colMap = (u: number) => {
      const r = s - u
      if (r <= 0) {
        return { x: u, phi: 0 }
      }
      if (r <= Math.PI * R) {
        return { x: s - R * Math.sin(r / R), phi: r / R }
      }
      return { x: s + FORESHORTEN * (r - Math.PI * R), phi: Math.PI }
    }
    const cStart = Math.max(0, Math.floor((s - Math.PI * R - u0) * S))
    for (let cx = X0 - 1; cx >= cStart; cx--) {
      const ma = colMap(cx / S + u0)
      const mb = colMap((cx + 1) / S + u0)
      const phi = (ma.phi + mb.phi) / 2
      if (phi <= 0) {
        continue
      }
      const xa = (ma.x - u0) * S
      const xb = (mb.x - u0) * S
      const d0 = Math.min(xa, xb)
      const dw = Math.max(0.6, Math.abs(xb - xa)) + 0.45
      if (phi < Math.PI / 2) {
        w.globalCompositeOperation = 'source-over'
        w.drawImage(this.front, cx, 0, 1, H, d0, 0, dw, H)
        const shade =
          0.34 * Math.sin(phi) - 0.1 * Math.max(0, Math.sin(phi * 2.2)) * (phi < 0.7 ? 1 : 0)
        w.globalCompositeOperation = 'source-atop'
        w.fillStyle =
          shade > 0
            ? `rgba(0,0,0,${shade * (dark ? 1.1 : 0.85)})`
            : `rgba(255,255,255,${-shade * 2})`
        w.fillRect(d0, 0, dw, H)
      } else {
        f.globalCompositeOperation = 'source-over'
        f.drawImage(this.backC, cx, 0, 1, H, d0, 0, dw, H)
        const q = (phi - Math.PI / 2) / (Math.PI / 2)
        const spec = Math.exp(-(((q - 0.62) / 0.16) ** 2)) * (dark ? 0.22 : 0.55)
        f.globalCompositeOperation = 'source-atop'
        f.fillStyle = `rgba(0,0,0,${(1 - q) * (dark ? 0.35 : 0.22)})`
        f.fillRect(d0, 0, dw, H)
        f.fillStyle = `rgba(255,255,255,${spec})`
        f.fillRect(d0, 0, dw, H)
      }
    }
    w.globalCompositeOperation = 'source-over'
    f.globalCompositeOperation = 'source-over'
    // The flat flap lying over the card, back side up (mirrored about the bend).
    const srcEnd = Math.round((s - Math.PI * R - u0) * S)
    if (srcEnd > 0) {
      const A = (s + FORESHORTEN * (s - Math.PI * R) - (1 + FORESHORTEN) * u0) * S
      f.save()
      f.setTransform(-FORESHORTEN, 0, 0, 1, A, 0)
      f.drawImage(this.backC, 0, 0, srcEnd, H, 0, 0, srcEnd, H)
      f.restore()
      // Soft light falling off from the bend.
      const gx0 = (s - u0) * S
      const lg = f.createLinearGradient(gx0, 0, gx0 + 70 * S, 0)
      lg.addColorStop(0, dark ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.35)')
      lg.addColorStop(1, 'rgba(255,255,255,0)')
      f.globalCompositeOperation = 'source-atop'
      f.fillStyle = lg
      f.fillRect(gx0, 0, 70 * S, H)
      f.globalCompositeOperation = 'source-over'
    }
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    const { t, cfg: c, S, Wws: W, Hws: H, uMinWS: u0, dark } = this
    const s = this.sAt(t)
    const w = this.wctx
    w.setTransform(1, 0, 0, 1, 0, 0)
    w.clearRect(0, 0, W, H)
    this.fctx.setTransform(1, 0, 0, 1, 0, 0)
    this.fctx.clearRect(0, 0, W, H)
    // The part still stuck down.
    const X0 = Math.max(0, Math.round((s - u0) * S))
    if (X0 < W) {
      w.drawImage(this.front, X0, 0, W - X0, H, X0, 0, W - X0, H)
    }
    this.drawBend(s)
    const pD = clamp((t - c.stroke) / c.detach)
    // The lifted flap's shadow on whatever is below it.
    const [dx, dy] = this.d
    const [nx, ny] = this.n
    w.save()
    w.globalAlpha = dark ? 0.55 : 0.2
    w.filter = `blur(${(3.2 * S).toFixed(1)}px) brightness(0)`
    w.drawImage(this.flap, (2.2 * dx + 3.4 * dy) * S, (2.2 * nx + 3.4 * ny) * S)
    w.restore()
    w.drawImage(this.flap, 0, 0)
    // The card's own shadow while it is still mostly down.
    if (s < this.Umax * 0.45 && pD <= 0) {
      this.drawShadow(ctx, 1 - clamp(s / (this.Umax * 0.45)))
    }
    // Lift-off: the whole sticker rises toward the viewer, drifts along the pull and fades.
    const up = easeOutQuad(pD)
    const alpha = 1 - easeInCubic(pD)
    if (alpha <= 0) {
      return
    }
    const pcx = this.x + this.w / 2
    const pcy = this.y + this.h / 2
    const sc = 1 + 0.06 * up
    const tx = dx * 10 * pD
    const ty = dy * 6 * pD - 12 * up
    const place = () => {
      ctx.translate(pcx + tx, pcy + ty)
      ctx.rotate((this.C[0] === 0 ? -1 : 1) * 0.035 * up)
      ctx.scale(sc, sc)
      ctx.translate(-pcx, -pcy)
      this.wsToStage(ctx)
    }
    if (pD > 0) {
      ctx.save()
      ctx.globalAlpha = alpha * (dark ? 0.5 : 0.22) * Math.min(1, pD * 4)
      ctx.filter = `blur(${((4 + 10 * up) * S).toFixed(1)}px) brightness(0)`
      ctx.translate(0, 4 + 10 * up)
      place()
      ctx.drawImage(this.ws, u0, this.vMinWS, W / S, H / S)
      ctx.restore()
    }
    ctx.save()
    ctx.globalAlpha = alpha
    place()
    ctx.drawImage(this.ws, u0, this.vMinWS, W / S, H / S)
    ctx.restore()
  }
}
