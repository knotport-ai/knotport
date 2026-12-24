// Blocks: the card cracks along a 36/18/9 px quad-tree (finer near the click), the pieces fly out from
// the impact, fall, bounce on the list's floor and fade. The impact pushes the neighbours away; their
// nudge springs bring them back.
import { clamp, easeOutCubic, smooth } from './exit-math'
import type { BlocksTempo } from './exit-tempo'
import { ExitFx, type ExitFxInit } from './exit-fx-base'

type Block = {
  x0: number
  y0: number
  bw: number
  bh: number
  size: number
  solid: boolean
  x: number
  y: number
  vx: number
  vy: number
  a: number
  va: number
  rest: boolean
  delay: number
  shade: number
}

const GRAVITY = 2300
const RESTITUTION = 0.42

export class BlocksFx extends ExitFx {
  readonly total: number
  private blocks: Block[] = []
  private shattered = false

  constructor(
    init: ExitFxInit,
    private readonly cfg: BlocksTempo
  ) {
    super(init)
    this.total = cfg.total
    this.blocks = this.split()
    // The impact pushes the direct neighbours outward; their nudge springs bring them back.
    const kick = 0.8
    for (const n of this.neighbors) {
      if (n.role === 'above') {
        n.kick(0, -250 * kick)
      } else if (n.role === 'below') {
        n.kick(0, 250 * kick)
      } else {
        n.kick((n.rect.x > this.x ? 1 : -1) * 220 * kick, 0)
      }
    }
  }

  private split(): Block[] {
    const r = this.rand
    const w = this.w
    const h = this.h
    const o = this.origin
    const S = this.S
    const W = this.bmp.width
    const H = this.bmp.height
    const src = this.snap.pixels
    const alphaAt = (lx: number, ly: number) => {
      const px = clamp(Math.round(lx * S), 0, W - 1)
      const py = clamp(Math.round(ly * S), 0, H - 1)
      return src[(py * W + px) * 4 + 3]
    }
    const blocks: Block[] = []
    const maxD = Math.hypot(w, h)
    const sub = (x0: number, y0: number, size: number): void => {
      if (x0 >= w || y0 >= h) {
        return
      }
      const cxl = Math.min(x0 + size / 2, w)
      const cyl = Math.min(y0 + size / 2, h)
      const near = 1 - clamp(Math.hypot(cxl - o.x, cyl - o.y) / (maxD * 0.75))
      const pSplit = size === 36 ? 0.3 + 0.55 * near : 0.18 + 0.55 * near
      if (size > 9 && r() < pSplit) {
        const hs = size / 2
        sub(x0, y0, hs)
        sub(x0 + hs, y0, hs)
        sub(x0, y0 + hs, hs)
        sub(x0 + hs, y0 + hs, hs)
        return
      }
      const bw = Math.min(size, w - x0)
      const bh = Math.min(size, h - y0)
      if (bw < 1 || bh < 1) {
        return
      }
      const cover = [
        alphaAt(x0 + bw / 2, y0 + bh / 2),
        alphaAt(x0 + 1, y0 + 1),
        alphaAt(x0 + bw - 1, y0 + 1),
        alphaAt(x0 + 1, y0 + bh - 1),
        alphaAt(x0 + bw - 1, y0 + bh - 1)
      ]
      const opaque = cover.filter((a) => a > 200).length
      if (opaque === 0) {
        return
      }
      blocks.push({
        x0,
        y0,
        bw,
        bh,
        size,
        solid: opaque === 5,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        a: 0,
        va: 0,
        rest: false,
        delay: 0,
        shade: 0
      })
    }
    for (let y = 0; y < h; y += 36) {
      for (let x = 0; x < w; x += 36) {
        sub(x, y, 36)
      }
    }
    return blocks
  }

  private shatter(): void {
    const r = this.rand
    const o = this.origin
    const diag = Math.hypot(this.w, this.h)
    for (const b of this.blocks) {
      const cx = b.x0 + b.bw / 2
      const cy = b.y0 + b.bh / 2
      const dl = Math.hypot(cx - o.x, cy - o.y) || 1
      const dx = (cx - o.x) / dl
      const dy = (cy - o.y) / dl
      const sm = (36 / b.size) ** 0.35
      const sp = r.range(70, 190) * sm
      b.x = this.x + cx
      b.y = this.y + cy
      b.vx = dx * sp + r.range(-35, 35)
      b.vy = dy * sp * 0.35 - r.range(140, 340) * (0.6 + 0.4 * sm)
      b.va = r.range(-4.2, 4.2) * (36 / b.size) ** 0.5
      // The break runs outward from the impact point.
      b.delay = (dl / diag) * 0.06
      b.shade = r.range(-0.06, 0.06)
    }
    this.shattered = true
  }

  protected override update(dt: number): void {
    if (!this.shattered && this.t >= this.cfg.impact) {
      this.shatter()
    }
    if (!this.shattered) {
      return
    }
    const { left, right, bottom: floor } = this.bounds
    for (const b of this.blocks) {
      if (b.rest) {
        continue
      }
      if (b.delay > 0) {
        b.delay -= dt
        continue
      }
      b.vy += GRAVITY * dt
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.a += b.va * dt
      const half = Math.max(b.bw, b.bh) * 0.5
      if (b.y + half > floor && b.vy > 0) {
        b.y = floor - half
        b.vy = -b.vy * RESTITUTION
        b.vx *= 0.8
        b.va *= 0.6
        if (Math.abs(b.vy) < 70) {
          b.vy = 0
          b.va = 0
          b.rest = true
        }
      }
      if (b.x - half < left && b.vx < 0) {
        b.x = left + half
        b.vx = -b.vx * RESTITUTION
      } else if (b.x + half > right && b.vx > 0) {
        b.x = right - half
        b.vx = -b.vx * RESTITUTION
      }
    }
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    const t = this.t
    const dark = this.dark
    const S = this.S
    if (!this.shattered) {
      // The squash of the impact, with seams appearing along the coming break lines.
      const k = Math.sin(Math.PI * clamp(t / this.cfg.impact))
      const ox = this.x + this.origin.x
      const oy = this.y + this.origin.y
      this.drawShadow(ctx, 1)
      ctx.save()
      ctx.translate(ox, oy)
      ctx.scale(1 + 0.03 * k, 1 - 0.05 * k)
      ctx.translate(-ox + Math.sin(t * 0.9) * 1.2 * k, -oy)
      ctx.drawImage(this.bmp, this.x, this.y, this.w, this.h)
      ctx.strokeStyle = dark ? `rgba(255,255,255,${0.22 * k})` : `rgba(10,10,10,${0.16 * k})`
      ctx.lineWidth = 0.8
      ctx.beginPath()
      for (const b of this.blocks) {
        ctx.rect(this.x + b.x0, this.y + b.y0, b.bw, b.bh)
      }
      ctx.stroke()
      ctx.restore()
      return
    }
    const fade = 1 - smooth(this.total - 200, this.total, t)
    if (fade <= 0) {
      return
    }
    const hi = dark ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.75)'
    const lo = dark ? 'rgba(0,0,0,0.45)' : 'rgba(25,33,50,0.14)'
    const side = dark ? '#141518' : '#d6d9df'
    for (const b of this.blocks) {
      ctx.save()
      ctx.globalAlpha = fade
      ctx.translate(b.x, b.y)
      ctx.rotate(b.a)
      const hw = b.bw / 2
      const hh = b.bh / 2
      if (b.solid) {
        ctx.fillStyle = side
        ctx.fillRect(-hw + 1.4, -hh + 1.9, b.bw, b.bh)
      }
      ctx.drawImage(this.bmp, b.x0 * S, b.y0 * S, b.bw * S, b.bh * S, -hw, -hh, b.bw, b.bh)
      if (b.solid) {
        if (b.shade) {
          ctx.fillStyle = b.shade > 0 ? `rgba(255,255,255,${b.shade})` : `rgba(0,0,0,${-b.shade})`
          ctx.fillRect(-hw, -hh, b.bw, b.bh)
        }
        ctx.fillStyle = hi
        ctx.fillRect(-hw, -hh, b.bw, 1)
        ctx.fillRect(-hw, -hh, 1, b.bh)
        ctx.fillStyle = lo
        ctx.fillRect(-hw, hh - 1, b.bw, 1)
        ctx.fillRect(hw - 1, -hh, 1, b.bh)
      }
      ctx.restore()
    }
  }

  override drawOver(ctx: CanvasRenderingContext2D): void {
    const k = clamp(this.t / 200)
    if (k >= 1) {
      return
    }
    ctx.save()
    ctx.strokeStyle = this.dark
      ? `rgba(255,255,255,${0.35 * (1 - k)})`
      : `rgba(10,10,10,${0.18 * (1 - k)})`
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(
      this.x + this.origin.x,
      this.y + this.origin.y,
      6 + 30 * easeOutCubic(k),
      0,
      Math.PI * 2
    )
    ctx.stroke()
    ctx.restore()
  }
}
