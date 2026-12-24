import { describe, expect, it } from 'vitest'
import {
  DRUM_BAR_RANGE_DEG,
  DRUM_POOL_SIZE,
  DRUM_RADIUS_PX,
  DRUM_STEP_DEG,
  drumBar,
  drumBarTheta,
  drumBarY,
  drumCenter,
  drumIndexAtY,
  drumPxPerMessage,
  drumRadiusFor,
  drumScrubGain,
  drumTick,
  drumVisibleRange
} from './timeline-drum-geometry'

const R = DRUM_RADIUS_PX
const COUNTS = [3, 12, 26, 27, 80, 640, 20_000]

describe('drum geometry', () => {
  it('foreshortens ticks by the cosine of their angle', () => {
    const facing = drumTick(10, 10, R, 0, 'plain')
    expect(facing).toEqual({ y: 0, scaleX: 1, scaleY: 1, opacity: 1 })
    const steps = 10
    const cos = Math.cos((steps * DRUM_STEP_DEG * Math.PI) / 180)
    const turned = drumTick(20, 10, R, 0, 'plain')
    expect(turned.y).toBeCloseTo(R * Math.sqrt(1 - cos * cos), 6)
    expect(turned.scaleX).toBeCloseTo(0.14 + 0.86 * cos, 6)
    expect(turned.scaleY).toBeCloseTo(0.82 + 0.18 * cos, 6)
    expect(turned.opacity).toBeCloseTo(cos ** 1.7, 6)
    expect(drumTick(0, 10, R, 0, 'plain').y).toBeCloseTo(-turned.y, 6)
  })

  it('fades ticks out before the edge and never needs more nodes than the pool', () => {
    expect(drumTick(26, 10, R, 0, 'plain').opacity).toBe(0)
    for (const count of COUNTS) {
      for (let step = 0; step <= 200; step += 1) {
        const [first, last] = drumVisibleRange(drumCenter((step / 200) * (count - 1), count), count)
        expect(last - first + 1).toBeLessThanOrEqual(DRUM_POOL_SIZE)
      }
    }
  })

  it.each(COUNTS)('keeps the bar on its own tick and in range with %i messages', (count) => {
    for (const view of [0, 1, Math.floor(count / 2), count - 1]) {
      const tick = drumTick(view, drumCenter(view, count), R, 0, 'plain')
      expect(drumBar(view, count, R).y).toBeCloseTo(tick.y, 6)
      expect(Math.abs(drumBarTheta(view, count))).toBeLessThanOrEqual(DRUM_BAR_RANGE_DEG + 1e-9)
    }
  })

  it('holds a short chat still, centred on its middle', () => {
    expect([0, 4, 8].map((view) => drumCenter(view, 9))).toEqual([4, 4, 4])
  })

  it.each(COUNTS)('finds the message under the pointer with %i messages', (count) => {
    for (const view of [0, 1, Math.floor(count / 2), count - 1]) {
      expect(drumIndexAtY(drumBarY(view, count, R), count, R)).toBeCloseTo(view, 4)
    }
    expect(drumIndexAtY(-9999, count, R)).toBeCloseTo(0, 6)
    expect(drumIndexAtY(9999, count, R)).toBeCloseTo(count - 1, 6)
  })

  it('slows a scrub to a quarter as the pointer leaves the axis', () => {
    expect([0, 40, 110, 145, 400].map(drumScrubGain)).toEqual([1, 1, 0.5, 0.25, 0.25])
    expect(drumPxPerMessage(10_000, 20_000, R)).toBeGreaterThanOrEqual(1.5)
  })

  it('shrinks in a short pane and gives up in a tiny one', () => {
    expect(drumRadiusFor(900)).toBe(R)
    expect(drumRadiusFor(360)).toBe(132)
    expect(drumRadiusFor(180)).toBeNull()
  })

  it('sets search hits apart from what was missed', () => {
    const [plain, hit, miss] = (['plain', 'hit', 'miss'] as const).map((tone) =>
      drumTick(12, 10, R, 0, tone)
    )
    expect(hit!.scaleX).toBeGreaterThan(plain!.scaleX)
    expect(hit!.scaleX * 15).toBeLessThan(drumBar(11, 24, R).scaleX * 24)
    expect(miss!.opacity).toBeLessThan(plain!.opacity / 2)
  })
})
