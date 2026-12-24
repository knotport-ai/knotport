// Burn's top layer: sparks thrown off the ember line, flakes of ash curling up from the char, and a
// little smoke. They spawn along the burning front and live on the overlay after the card is gone.
import { clamp, type Rng } from './exit-math'
import { fireSprites } from './exit-sprites'

type Spark = {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  w: number
  seed: number
}
type Ash = {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  shape: [number, number][]
  rot: number
  vr: number
  hot: boolean
  seed: number
}
type Smoke = {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
}

/** A point on the card (stage px) whose ignition distance lies in [from, to), or null. */
export type FrontSampler = (from: number, to: number) => { x: number; y: number } | null

export class BurnDebris {
  private sparks: Spark[] = []
  private ash: Ash[] = []
  private smoke: Smoke[] = []

  constructor(private readonly r: Rng) {}

  get empty(): boolean {
    return !this.sparks.length && !this.ash.length && !this.smoke.length
  }

  /** One frame's spawn around the front at distance `F`, scaled by the tempo's emission. */
  emit(sample: FrontSampler, F: number, em: number): void {
    const r = this.r
    const sparkCount = (r() < 0.6 ? 2 : 1) * em
    for (let k = 0; k < sparkCount; k++) {
      const pt = sample(F - 0.5, F + 1)
      if (!pt) {
        break
      }
      this.sparks.push({
        x: pt.x,
        y: pt.y,
        vx: r.range(-80, 80),
        vy: r.range(-250, -100),
        age: 0,
        life: r.range(0.5, 1.15) * 0.75,
        w: r.range(0.8, 1.6),
        seed: r() * 10
      })
    }
    for (let k = 0; k < 2; k++) {
      if (r() > 0.75 * em + 0.1) {
        continue
      }
      const pt = sample(F - 9, F - 4)
      if (!pt) {
        break
      }
      const sz = r.range(1.3, 3.6)
      const shape = [0, 1, 2, 3].map((q): [number, number] => {
        const a = (q / 4) * Math.PI * 2 + r.range(-0.4, 0.4)
        const rr = sz * r.range(0.6, 1.1)
        return [Math.cos(a) * rr, Math.sin(a) * rr]
      })
      this.ash.push({
        x: pt.x,
        y: pt.y,
        vx: r.range(-22, 22),
        vy: r.range(-48, -14),
        age: 0,
        life: r.range(1, 1.8) * 0.6,
        shape,
        rot: r() * 6,
        vr: r.range(-5, 5),
        hot: r() < 0.4,
        seed: r() * 10
      })
    }
    if (r() < 0.22 * em) {
      const pt = sample(F - 6, F)
      if (pt) {
        this.smoke.push({
          x: pt.x,
          y: pt.y,
          vx: r.range(-8, 8),
          vy: r.range(-36, -20),
          age: 0,
          life: r.range(0.9, 1.4) * 0.6,
          size: r.range(14, 24)
        })
      }
    }
  }

  /** Sparks drift on the updraft, ash tumbles and slows, smoke spreads; spent pieces go. */
  step(dt: number, t: number): void {
    for (const s of this.sparks) {
      s.vy -= 30 * dt
      s.vx = s.vx * 0.985 + Math.sin(t * 0.004 + s.seed * 3) * 30 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.age += dt
    }
    for (const a of this.ash) {
      a.vy -= 8 * dt
      a.vx = (a.vx + Math.sin(a.age * 2.6 + a.seed) * 22 * dt) * 0.99
      a.x += a.vx * dt
      a.y += a.vy * dt
      a.rot += a.vr * dt
      a.age += dt
    }
    for (const s of this.smoke) {
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.size += 18 * dt
      s.age += dt
    }
    this.sparks = this.sparks.filter((f) => f.age < f.life)
    this.ash = this.ash.filter((f) => f.age < f.life)
    this.smoke = this.smoke.filter((f) => f.age < f.life)
  }

  draw(ctx: CanvasRenderingContext2D, dark: boolean): void {
    const sprites = fireSprites()
    ctx.save()
    for (const s of this.smoke) {
      const k = s.age / s.life
      ctx.globalCompositeOperation = dark ? 'screen' : 'multiply'
      ctx.globalAlpha = Math.sin(Math.PI * k) * (dark ? 0.35 : 0.3)
      const sprite = dark ? sprites.smokeDark : sprites.smoke
      ctx.drawImage(sprite, s.x - s.size / 2, s.y - s.size / 2, s.size, s.size)
    }
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
    ctx.lineCap = 'round'
    for (const s of this.sparks) {
      const k = s.age / s.life
      const fl = 0.65 + 0.35 * Math.sin(s.age * 38 + s.seed * 5)
      ctx.globalAlpha = clamp((1 - k) * fl)
      ctx.strokeStyle = dark
        ? `rgb(255,${(236 - 120 * k) | 0},${(160 - 130 * k) | 0})`
        : `rgb(${(250 - 20 * k) | 0},${(140 - 70 * k) | 0},${(30 - 10 * k) | 0})`
      ctx.lineWidth = s.w
      ctx.beginPath()
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03)
      ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
    for (const a of this.ash) {
      this.drawFlake(ctx, a, dark)
    }
    ctx.restore()
  }

  private drawFlake(ctx: CanvasRenderingContext2D, a: Ash, dark: boolean): void {
    const k = a.age / a.life
    ctx.save()
    ctx.translate(a.x, a.y)
    ctx.rotate(a.rot)
    ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(a.rot * 1.7)))
    ctx.beginPath()
    ctx.moveTo(a.shape[0][0], a.shape[0][1])
    for (let q = 1; q < 4; q++) {
      ctx.lineTo(a.shape[q][0], a.shape[q][1])
    }
    ctx.closePath()
    const fade = (1 - k) ** 1.3
    if (a.hot && k < 0.35) {
      const hk = 1 - k / 0.35
      ctx.fillStyle = `rgba(${(60 + 190 * hk) | 0},${(40 + 70 * hk) | 0},${(30 + 10 * hk) | 0},${0.85 * fade})`
    } else {
      ctx.fillStyle = dark ? `rgba(150,145,140,${0.7 * fade})` : `rgba(48,42,38,${0.72 * fade})`
    }
    ctx.fill()
    ctx.restore()
  }
}
