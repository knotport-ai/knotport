// Burn: the card catches where it was clicked and a ragged front eats across it, with five layers:
// a warm backlight, a scorched char edge, a glowing ember line, flame tongues, and sparks with ash.
// Its neighbours pick up a warm rim on the side facing the fire and a faint heat shimmer.
import { clamp, easeInOutSine, lerp, smooth } from './exit-math'
import { fireSprites } from './exit-sprites'
import type { BurnTempo } from './exit-tempo'
import type { ExitFxInit, ExitNeighbor, NeighborMods } from './exit-fx-base'
import { BurnDebris } from './exit-fx-burn-debris'
import { PixelFx, type Flame } from './exit-fx-pixels'

/** About what a board card's backlight reaches. */
const BACKLIGHT_MAX_PX = 360

export class BurnFx extends PixelFx {
  readonly total: number
  private flames: Flame[] = []
  private readonly debris: BurnDebris
  private lx: number
  private ly: number
  private F = 0
  private p = 0

  constructor(
    init: ExitFxInit,
    private readonly cfg: BurnTempo
  ) {
    super(init)
    this.total = cfg.total
    this.debris = new BurnDebris(this.rand)
    const o = this.origin
    this.deferField(
      (lx, ly, nz) =>
        Math.hypot(lx - o.x, (ly - o.y) * 1.12) +
        (nz.fbm(lx * 0.03, ly * 0.03, 4) - 0.5) * 54 +
        (nz.fbm(lx * 0.11 + 37, ly * 0.11 + 11, 3) - 0.5) * 10
    )
    this.lx = this.x + o.x
    this.ly = this.y + o.y
  }

  private fire(): number {
    const c = this.cfg
    const t = this.t
    const ig = smooth(0, c.ignite + 160, t)
    const p = clamp((t - c.ignite) / c.front)
    const live = t < c.ignite + c.front ? 1 : Math.exp(-(t - c.ignite - c.front) / 200)
    const flick = 1 + 0.09 * Math.sin(t * 0.031) + 0.06 * Math.sin(t * 0.083 + 1.3)
    return ig * live * (0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, p * 1.1 + 0.12))) * flick
  }

  protected override particlesDone(): boolean {
    return !this.flames.length && this.debris.empty
  }

  protected override update(dt: number): void {
    this.ensureField()
    const c = this.cfg
    const p = clamp((this.t - c.ignite) / c.front)
    this.p = p
    this.F = lerp(this.F0, this.F1, easeInOutSine(p) * 0.65 + p * 0.35)
    const r = this.rand
    const em = c.emit
    const F = this.F
    if (this.t >= c.ignite && p < 1) {
      let sx = 0
      let sy = 0
      let cnt = 0
      for (let k = 0; k < Math.round(10 * em); k++) {
        const i = this.sampleT(F - 0.5, F + 1.5)
        if (i < 0) {
          break
        }
        const pt = this.pixToStage(i)
        sx += pt.x
        sy += pt.y
        cnt++
        this.flames.push({
          x: pt.x,
          y: pt.y,
          vx: r.range(-14, 14),
          vy: r.range(-62, -24),
          age: 0,
          life: r.range(0.28, 0.52) * 0.75,
          size: r.range(5, 11.5),
          seed: r() * 10
        })
      }
      if (cnt) {
        this.lx += (sx / cnt - this.lx) * 0.22
        this.ly += (sy / cnt - this.ly) * 0.22
      }
      this.debris.emit(
        (from, to) => {
          const i = this.sampleT(from, to)
          return i < 0 ? null : this.pixToStage(i)
        },
        F,
        em
      )
    }
    const tt = this.t
    for (const f of this.flames) {
      f.vy -= 150 * dt
      f.vx += Math.sin(f.age * 13 + f.seed) * 40 * dt
      f.x += f.vx * dt
      f.y += f.vy * dt
      f.age += dt
    }
    this.debris.step(dt, tt)
    this.flames = this.flames.filter((f) => f.age < f.life)
  }

  private renderPixels(): void {
    const { src, T, F } = this
    const o = this.oimg.data
    const g = this.gimg.data
    const EW = 2.6
    const CW = 20
    const SW = 18
    const tt = this.t * 0.021
    const dark = this.dark
    for (let i = 0, j = 0; i < T.length; i++, j += 4) {
      const a = src[j + 3]
      if (a === 0) {
        o[j + 3] = 0
        g[j + 3] = 0
        continue
      }
      const d = T[i] - F
      let r = src[j]
      let gg = src[j + 1]
      let b = src[j + 2]
      let al = a
      let glow = 0
      if (d < -1.8) {
        al = 0
      } else if (d < 0) {
        const k = (d + 1.8) / 1.8
        r = 255
        gg = 90 + 70 * k
        b = 22
        al = a * k
        glow = 0.9 * k
      } else if (d < EW) {
        const k = d / EW
        const fl = 0.86 + 0.14 * Math.sin(T[i] * 1.3 + tt)
        r = 255
        gg = (240 - 96 * k) * fl
        b = (184 - 140 * k) * fl
        glow = (1 - 0.4 * k) * fl
      } else if (d < EW + CW) {
        const k = (d - EW) / CW
        const ch = k < 0.55 ? k / 0.55 : 1
        const m = k < 0.5 ? 0 : (k - 0.5) / 0.5
        const mm = m * m * (3 - 2 * m)
        const cr = 18 + 58 * ch
        const cg = 11 + 33 * ch
        const cb = 7 + 15 * ch
        r = cr + (r * 0.8 - cr) * mm
        gg = cg + (gg * 0.62 - cg) * mm
        b = cb + (b * 0.4 - cb) * mm
        const heat = 1 - k
        const h4 = heat * heat * heat * heat
        r += (dark ? 170 : 150) * h4
        gg += 46 * h4
        glow = h4 * 0.4
      } else if (d < EW + CW + SW) {
        const k = 1 - (d - EW - CW) / SW
        const s = k * k * 0.6
        r *= 1 - s * 0.2
        gg *= 1 - s * 0.38
        b *= 1 - s * 0.6
      }
      o[j] = r
      o[j + 1] = gg
      o[j + 2] = b
      o[j + 3] = al
      if (glow > 0) {
        g[j] = 255
        g[j + 1] = 110 + 110 * glow
        g[j + 2] = 30 + 40 * glow
        g[j + 3] = 255 * Math.min(1, glow)
      } else {
        g[j + 3] = 0
      }
    }
    this.octx.putImageData(this.oimg, 0, 0)
    this.gctx.putImageData(this.gimg, 0, 0)
  }

  override drawUnder(ctx: CanvasRenderingContext2D): void {
    const fire = this.fire()
    if (fire < 0.01) {
      return
    }
    // A board card glows whole; a full-width list row only around the front, so the page is not lit.
    const R = Math.min(this.w * 0.85, BACKLIGHT_MAX_PX)
    const cx = clamp(this.x + this.w / 2, this.lx - R * 0.5, this.lx + R * 0.5)
    const cy = this.y + this.h / 2
    ctx.save()
    ctx.globalCompositeOperation = this.dark ? 'lighter' : 'multiply'
    ctx.translate(cx, cy)
    ctx.scale(1, 0.62)
    let g = ctx.createRadialGradient(0, 0, 0, 0, 0, R)
    if (this.dark) {
      g.addColorStop(0, `rgba(255,118,40,${0.3 * fire})`)
      g.addColorStop(0.5, `rgba(255,88,28,${0.12 * fire})`)
      g.addColorStop(1, 'rgba(255,70,20,0)')
    } else {
      g.addColorStop(0, `rgba(255,170,118,${0.5 * fire})`)
      g.addColorStop(0.5, `rgba(255,200,160,${0.25 * fire})`)
      g.addColorStop(1, 'rgba(255,230,210,0)')
    }
    ctx.fillStyle = g
    ctx.fillRect(-R, -R, R * 2, R * 2)
    ctx.restore()
    ctx.save()
    ctx.globalCompositeOperation = this.dark ? 'lighter' : 'multiply'
    g = ctx.createRadialGradient(this.lx, this.ly, 0, this.lx, this.ly, 80)
    g.addColorStop(
      0,
      this.dark ? `rgba(255,150,60,${0.34 * fire})` : `rgba(255,178,120,${0.5 * fire})`
    )
    g.addColorStop(1, this.dark ? 'rgba(255,110,40,0)' : 'rgba(255,220,190,0)')
    ctx.fillStyle = g
    ctx.fillRect(this.lx - 80, this.ly - 80, 160, 160)
    ctx.restore()
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    if (!this.fieldBuilt) {
      this.drawUnlit(ctx)
      return
    }
    this.drawShadow(ctx, 1 - clamp(this.p * 1.6))
    this.renderPixels()
    ctx.drawImage(this.out, this.x, this.y, this.w, this.h)
    const t = this.t
    const ignite = this.cfg.ignite
    // The flare at the click before the front starts moving.
    if (t < ignite + 200) {
      const k = clamp(t / (ignite + 60)) * (1 - clamp((t - ignite) / 200))
      const s = 26 * k
      const sprites = fireSprites()
      ctx.save()
      ctx.globalCompositeOperation = this.dark ? 'lighter' : 'source-over'
      ctx.globalAlpha = k
      const sprite = this.dark ? sprites.ember : sprites.emberLight
      ctx.drawImage(sprite, this.x + this.origin.x - s / 2, this.y + this.origin.y - s / 2, s, s)
      ctx.restore()
    }
    this.drawBloom(ctx, this.fire())
    this.drawFlames(ctx, this.flames, 1.9)
  }

  override drawOver(ctx: CanvasRenderingContext2D): void {
    this.debris.draw(ctx, this.dark)
  }

  override affect(neighbor: ExitNeighbor, mods: NeighborMods): void {
    const fire = this.fire()
    if (fire < 0.02) {
      return
    }
    const { x: ix, y: iy, w, h } = neighbor.rect
    const dx = Math.max(ix - this.lx, 0, this.lx - (ix + w))
    const dy = Math.max(iy - this.ly, 0, this.ly - (iy + h))
    const near = clamp(1 - Math.hypot(dx, dy) / 190)
    const role = neighbor.role
    const intensity = fire * near ** 1.1 * (role === 'side' ? 0.75 : 1.05)
    const side =
      role === 'above' ? 'bottom' : role === 'below' ? 'top' : ix > this.x ? 'left' : 'right'
    mods.rims.push({ side, intensity })
    const amp =
      4.6 * fire * (role === 'above' ? 1 : role === 'below' ? 0.55 : 0.4) * clamp(near + 0.35)
    if (amp > mods.shimmer) {
      mods.shimmer = amp
      mods.shimmerTop = role === 'below'
    }
  }
}
