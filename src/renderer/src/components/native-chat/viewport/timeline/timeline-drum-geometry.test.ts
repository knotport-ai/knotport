import { describe, expect, it } from 'vitest'
import {
  DRUM_BAR_RANGE_DEG,
  DRUM_POOL_SIZE,
  DRUM_RADIUS_PX,
  DRUM_REST_BAR_OPACITY,
  DRUM_REST_TICK_OPACITY,
  DRUM_STEP_DEG,
  DRUM_TICK_WIDTH_PX,
  drumBar,
  drumBarTheta,
  drumBarY,
  drumCenter,
  drumIndexAtY,
  drumPxPerMessage,
  drumRadiusFor,
  drumScrubGain,
  drumTick,
  drumUnderBar,
  drumVisibleRange
} from './timeline-drum-geometry'

const R = DRUM_RADIUS_PX
const COUNTS = [3, 12, 26, 27, 80, 640, 20_000]
const AWAKE = 1
const RESTING = 0

describe('drum geometry', () => {
  it('foreshortens ticks by the cosine of their angle once awake', () => {
    const facing = drumTick(10, 10, R, AWAKE, 'plain')
    expect(facing).toEqual({ y: 0, scaleX: 1, scaleY: 1, opacity: 1 })
    const steps = 10
    const cos = Math.cos((steps * DRUM_STEP_DEG * Math.PI) / 180)
    const turned = drumTick(20, 10, R, AWAKE, 'plain')
    expect(turned.y).toBeCloseTo(R * Math.sqrt(1 - cos * cos), 6)
    expect(turned.scaleX).toBeCloseTo(0.14 + 0.86 * cos, 6)
    expect(turned.scaleY).toBeCloseTo(0.82 + 0.18 * cos, 6)
    expect(turned.opacity).toBeCloseTo(1.2 * cos ** 1.7, 6)
    expect(drumTick(0, 10, R, AWAKE, 'plain').y).toBeCloseTo(-turned.y, 6)
  })

  it('rests as an even strip of short, quiet dashes on the same rhythm', () => {
    const ticks = [0, 4, 8, 10, 12, 16, 20].map((index) => drumTick(index, 10, R, RESTING, 'plain'))
    const widths = ticks.map((tick) => tick.scaleX * DRUM_TICK_WIDTH_PX)
    for (const width of widths) {
      expect(width).toBeGreaterThanOrEqual(8)
      expect(width).toBeLessThanOrEqual(10)
    }
    expect(new Set(widths).size).toBe(1)
    const opacities = ticks.map((tick) => tick.opacity)
    expect(Math.max(...opacities)).toBeLessThanOrEqual(DRUM_REST_TICK_OPACITY)
    expect(Math.min(...opacities) / Math.max(...opacities)).toBeGreaterThan(0.8)
    // Same places as the full drum: waking changes the ticks, never where they sit.
    for (const index of [0, 6, 13, 20]) {
      expect(drumTick(index, 10, R, RESTING, 'plain').y).toBe(
        drumTick(index, 10, R, AWAKE, 'plain').y
      )
    }
    expect(drumTick(26, 10, R, RESTING, 'plain').opacity).toBe(0)
  })

  it('accents the reader at rest only softly, never as the full bar', () => {
    const rest = drumBar(40, 80, R, RESTING)
    const awake = drumBar(40, 80, R, AWAKE)
    const facing = drumTick(10, 10, R, RESTING, 'plain')
    expect(rest.scaleX * 24).toBeGreaterThanOrEqual(12)
    expect(rest.scaleX * 24).toBeLessThanOrEqual(13)
    expect(rest.scaleX * 24).toBeGreaterThan(facing.scaleX * DRUM_TICK_WIDTH_PX)
    expect(rest.opacity).toBe(DRUM_REST_BAR_OPACITY)
    // The bar is full ink and a tick at most 62% (`--drum-tick` in a dark chat): mildly brighter.
    expect(rest.opacity).toBeGreaterThan(facing.opacity * 0.62 * 1.3)
    expect(rest.opacity).toBeLessThan(facing.opacity * 0.62 * 2)
    expect(rest.y).toBe(awake.y)
    expect(awake.opacity).toBe(1)
    expect(awake.scaleX).toBeGreaterThan(rest.scaleX * 1.5)
    // The tick under it gives way at rest, so the accent is one even capsule; it slides off smoothly.
    expect([39, 39.5, 40, 40.25, 41].map((view) => drumUnderBar(40, view, RESTING))).toEqual([
      1, 0.5, 0, 0.25, 1
    ])
    expect(drumUnderBar(40, 40, AWAKE)).toBe(1)
    const half = drumBar(40, 80, R, 0.5)
    expect(half.scaleX).toBeCloseTo((rest.scaleX + awake.scaleX) / 2, 6)
    expect(half.opacity).toBeCloseTo((rest.opacity + awake.opacity) / 2, 6)
  })

  it('fades ticks out before the edge and never needs more nodes than the pool', () => {
    expect(drumTick(26, 10, R, AWAKE, 'plain').opacity).toBe(0)
    for (const count of COUNTS) {
      for (let step = 0; step <= 200; step += 1) {
        const [first, last] = drumVisibleRange(drumCenter((step / 200) * (count - 1), count), count)
        expect(last - first + 1).toBeLessThanOrEqual(DRUM_POOL_SIZE)
      }
    }
  })

  it.each(COUNTS)('keeps the bar on its own tick and in range with %i messages', (count) => {
    for (const view of [0, 1, Math.floor(count / 2), count - 1]) {
      for (const wake of [RESTING, AWAKE]) {
        const tick = drumTick(view, drumCenter(view, count), R, wake, 'plain')
        expect(drumBar(view, count, R, wake).y).toBeCloseTo(tick.y, 6)
      }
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
      drumTick(12, 10, R, AWAKE, tone)
    )
    expect(hit!.scaleX).toBeGreaterThan(plain!.scaleX)
    expect(hit!.scaleX * 15).toBeLessThan(drumBar(11, 24, R, AWAKE).scaleX * 24)
    expect(miss!.opacity).toBeLessThan(plain!.opacity / 2)
  })
})
