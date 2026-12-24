// Plume: the card dissolves upward from its bottom edge into one tall body of flame that leans toward
// its centre, shedding a few glowing fragments and embers.
import { clamp, lerp, smooth } from './exit-math'
import { fireSprites } from './exit-sprites'
import type { PlumeTempo } from './exit-tempo'
import type { ExitFxInit, ExitNeighbor, NeighborMods } from './exit-fx-base'
import { PixelFx, type Flame } from './exit-fx-pixels'
import { shadePlumePixels } from './exit-fx-plume-pixels'

type Fragment = {
  x: number
  y: number
  px: number
  py: number
  sz: number
  vx: number
  vy: number
  a: number
  va: number
  age: number
  life: number
}
type Ember = {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  seed: number
}

export class PlumeFx extends PixelFx {
  readonly total: number
  private flames: Flame[] = []
  private frags: Fragment[] = []
  private embers: Ember[] = []
  private frontY: number
  private cx: number
  private p = 0
  private F = 0

  constructor(
    init: ExitFxInit,
    private readonly cfg: PlumeTempo
  ) {
    super(init)
    this.total = cfg.total
    const w = this.w
    const h = this.h
    this.deferField(
      (lx, ly, nz) =>
        h -
        ly +
        (nz.fbm(lx * 0.04, ly * 0.04, 4) - 0.5) * 30 -
        Math.max(0, 1 - Math.abs(lx - w / 2) / (w / 2)) ** 1.6 * 26
    )
    this.frontY = this.y + h
    this.cx = this.x + w / 2
  }

  private heightScale(p: number): number {
    return p < 0.6 ? lerp(0.32, 1, p / 0.6) : lerp(1, 0.72, (p - 0.6) / 0.4)
  }

  private fire(): number {
    const p = clamp(this.t / this.cfg.dissolve)
    const tail = this.t > this.cfg.dissolve ? Math.exp(-(this.t - this.cfg.dissolve) / 170) : 1
    return smooth(0, 110, this.t) * tail * (0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, p * 1.25)))
  }

  protected override particlesDone(): boolean {
    return !this.flames.length && !this.frags.length && !this.embers.length
  }

  protected override update(dt: number): void {
    this.ensureField()
    const p = clamp(this.t / this.cfg.dissolve)
    this.p = p
    this.F = lerp(this.F0, this.F1, p * p * 0.3 + p * 0.7)
    const F = this.F
    const r = this.rand
    const em = this.cfg.emit
    const tt = this.t
    const cx = (this.cx = this.x + this.w / 2 + Math.sin(tt * 0.004) * 5)
    const hw = 36 + 26 * (0.5 + 0.5 * Math.sin(tt * 0.0093))
    const hs = this.heightScale(p)
    if (p < 1) {
      let sy = 0
      let cnt = 0
      for (let k = 0; k < Math.round(17 * em); k++) {
        const i = this.sampleT(F - 0.8, F + 2.5)
        if (i < 0) {
          break
        }
        const pt = this.pixToStage(i)
        sy += pt.y
        cnt++
        const off = pt.x - cx
        const feeder = Math.abs(off) > hw
        this.flames.push({
          x: pt.x,
          y: pt.y,
          vx: feeder ? -off * r.range(2.4, 3.4) : r.range(-25, 25),
          vy: -r.range(170, 270) * hs,
          age: 0,
          life: r.range(0.55, 0.95) * 0.7,
          size: r.range(15, 28) * (feeder ? 0.62 : 1),
          seed: r() * 10,
          hs,
          plume: true
        })
      }
      if (cnt) {
        this.frontY += (sy / cnt - this.frontY) * 0.3
      }
      for (let k = 0; k < 2; k++) {
        if (r() > 0.7 * em) {
          continue
        }
        const i = this.sampleT(F - 1, F + 1.2)
        if (i < 0) {
          break
        }
        const pt = this.pixToStage(i)
        this.frags.push({
          x: pt.x,
          y: pt.y,
          px: pt.px,
          py: pt.py,
          sz: r.range(2.6, 6.5),
          vx: (pt.x - cx) * r.range(0.5, 1.5) + r.range(-40, 40),
          vy: -r.range(70, 170),
          a: r() * 6,
          va: r.range(-7, 7),
          age: 0,
          life: r.range(0.55, 1) * 0.7
        })
      }
      for (let k = 0; k < 2; k++) {
        if (r() > 0.85 * em) {
          continue
        }
        const i = this.sampleT(F - 1, F + 2)
        if (i < 0) {
          break
        }
        const pt = this.pixToStage(i)
        this.embers.push({
          x: pt.x,
          y: pt.y,
          vx: r.range(-70, 70) + (pt.x - cx) * 0.4,
          vy: -r.range(90, 210),
          age: 0,
          life: r.range(0.7, 1.35) * 0.65,
          size: r.range(1.2, 2.5),
          seed: r() * 10
        })
      }
    }
    for (const f of this.flames) {
      f.vx = (f.vx - (f.x - cx) * 7 * dt) * 0.965
      f.vy -= 520 * (f.hs ?? 1) * dt
      f.x += f.vx * dt + Math.sin(f.y * 0.045 + tt * 0.011 + f.seed) * 24 * dt
      f.y += f.vy * dt
      f.age += dt
    }
    for (const f of this.frags) {
      f.vy -= 30 * dt
      f.vx *= 0.99
      f.x += f.vx * dt
      f.y += f.vy * dt
      f.a += f.va * dt
      f.age += dt
    }
    for (const e of this.embers) {
      e.vx = (e.vx + Math.sin(e.y * 0.03 + tt * 0.003 + e.seed) * 60 * dt) * 0.99
      e.vy -= 20 * dt
      e.x += e.vx * dt
      e.y += e.vy * dt
      e.age += dt
    }
    this.flames = this.flames.filter((f) => f.age < f.life)
    this.frags = this.frags.filter((f) => f.age < f.life)
    this.embers = this.embers.filter((f) => f.age < f.life)
  }

  private renderPixels(): void {
    shadePlumePixels(this.src, this.T, this.F, this.oimg.data, this.gimg.data)
    this.octx.putImageData(this.oimg, 0, 0)
    this.gctx.putImageData(this.gimg, 0, 0)
  }

  override drawUnder(ctx: CanvasRenderingContext2D): void {
    const fire = this.fire()
    if (fire < 0.01) {
      return
    }
    const H = Math.max(90, 300 * this.heightScale(this.p) * clamp(fire * 1.15))
    const top = this.frontY - H
    const cy = (this.frontY + top) / 2
    const R = H * 0.62 + 46
    ctx.save()
    ctx.globalCompositeOperation = this.dark ? 'lighter' : 'multiply'
    ctx.translate(this.cx, cy)
    ctx.scale(0.72, 1)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R)
    if (this.dark) {
      g.addColorStop(0, `rgba(255,112,40,${0.24 * fire})`)
      g.addColorStop(0.55, `rgba(255,80,24,${0.12 * fire})`)
      g.addColorStop(1, 'rgba(255,60,20,0)')
    } else {
      g.addColorStop(0, `rgba(255,168,112,${0.55 * fire})`)
      g.addColorStop(0.55, `rgba(255,196,150,${0.25 * fire})`)
      g.addColorStop(1, 'rgba(255,228,206,0)')
    }
    ctx.fillStyle = g
    ctx.fillRect(-R, -R, R * 2, R * 2)
    ctx.restore()
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    if (!this.fieldBuilt) {
      this.drawUnlit(ctx)
      return
    }
    this.drawShadow(ctx, 1 - clamp(this.p * 1.5))
    this.renderPixels()
    ctx.drawImage(this.out, this.x, this.y, this.w, this.h)
    this.drawBloom(ctx, this.fire())
    this.drawFlames(ctx, this.flames, 1.5)
  }

  override drawOver(ctx: CanvasRenderingContext2D): void {
    const dark = this.dark
    const S = this.S
    ctx.save()
    for (const f of this.frags) {
      const k = f.age / f.life
      const s = f.sz * (1 - 0.5 * k)
      ctx.save()
      ctx.translate(f.x, f.y)
      ctx.rotate(f.a)
      ctx.globalAlpha = clamp(1 - k)
      const sx = Math.max(0, f.px - f.sz * S * 0.5)
      const sy = Math.max(0, f.py - f.sz * S * 0.5)
      ctx.drawImage(this.bmp, sx, sy, f.sz * S, f.sz * S, -s / 2, -s / 2, s, s)
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
      ctx.globalAlpha = clamp((0.3 + 0.7 * k) * (1 - k) * 1.6) * (dark ? 0.9 : 0.75)
      ctx.fillStyle = k < 0.4 ? 'rgb(255,170,70)' : 'rgb(240,90,30)'
      ctx.fillRect(-s / 2, -s / 2, s, s)
      ctx.restore()
    }
    const sprites = fireSprites()
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
    const sprite = dark ? sprites.ember : sprites.emberLight
    for (const e of this.embers) {
      const k = e.age / e.life
      const fl = 0.7 + 0.3 * Math.sin(e.age * 30 + e.seed * 4)
      ctx.globalAlpha = clamp((1 - k) * fl)
      const s = e.size * 7
      ctx.drawImage(sprite, e.x - s / 2, e.y - s / 2, s, s)
    }
    ctx.restore()
  }

  override affect(neighbor: ExitNeighbor, mods: NeighborMods): void {
    const fire = this.fire()
    if (fire < 0.02) {
      return
    }
    const role = neighbor.role
    const intensity = fire * (role === 'above' ? 1.05 : role === 'below' ? 0.85 : 0.7)
    const side =
      role === 'above'
        ? 'bottom'
        : role === 'below'
          ? 'top'
          : neighbor.rect.x > this.x
            ? 'left'
            : 'right'
    mods.rims.push({ side, intensity })
    const amp = 4.6 * fire * (role === 'above' ? 1 : role === 'below' ? 0.5 : 0.3)
    if (amp > mods.shimmer) {
      mods.shimmer = amp
      mods.shimmerTop = role === 'below'
    }
  }
}
