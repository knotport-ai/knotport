import { describe, expect, it } from 'vitest'
import { loaderCurvePoint, loaderStateCurve, measureLoaderCurve } from './rose-curve'
import {
  createLoaderMotion,
  easeOutCubic,
  loaderMarkProgress,
  loaderMotionActive,
  loaderShakeOffset,
  setLoaderMotionState,
  stepLoaderMotion,
  type LoaderMotion
} from './semantic-loader-motion'
import {
  loaderTrailTone,
  loaderTrailWidth,
  mixLoaderInk,
  paintLoader
} from './semantic-loader-paint'
import {
  LOADER_CROSS,
  LOADER_CURVE_POINTS,
  LOADER_MORPH_MS,
  LOADER_PACE,
  LOADER_RADIUS_UNITS,
  LOADER_TICK,
  type LoaderLiveState
} from './semantic-loader-tokens'

const LIVE: LoaderLiveState[] = ['thinking', 'working', 'waiting']

function run(motion: LoaderMotion, ms: number): void {
  for (let at = 0; at < ms; at += 10) {
    stepLoaderMotion(motion, 0.01)
  }
}

/** Petal tips: places the curve comes out to its full radius. */
function petals(state: LoaderLiveState): number {
  const curve = loaderStateCurve(state)
  const radii = Array.from({ length: LOADER_CURVE_POINTS }, (_, i) =>
    Math.hypot(curve[2 * i]!, curve[2 * i + 1]!)
  )
  return radii.filter((radius, i) => {
    const before = radii.at(i - 1)!
    const after = radii[(i + 1) % radii.length]!
    return radius > 24 && radius >= before && radius > after
  }).length
}

describe('rose curves', () => {
  it('draws three petals thinking, five working and four waiting', () => {
    expect(LIVE.map(petals)).toEqual([3, 5, 4])
  })

  it.each(LIVE)('spaces 240 points of %s evenly inside the radius', (state) => {
    const curve = loaderStateCurve(state)
    expect(curve).toHaveLength(LOADER_CURVE_POINTS * 2)
    const lengths = measureLoaderCurve(curve)
    const spans = Array.from(lengths.slice(1), (length, i) => length - lengths[i]!)
    const mean = lengths.at(-1)! / spans.length
    // A chord across a tight petal tip is a little shorter than the arc it stands for.
    expect(Math.max(...spans)).toBeLessThan(mean * 1.05)
    expect(Math.min(...spans)).toBeGreaterThan(mean * 0.6)
    for (let i = 0; i < curve.length; i += 2) {
      expect(Math.hypot(curve[i]!, curve[i + 1]!)).toBeLessThanOrEqual(LOADER_RADIUS_UNITS + 1e-6)
    }
  })

  it('wraps past either end of the lap', () => {
    const curve = loaderStateCurve('thinking')
    const lengths = measureLoaderCurve(curve)
    const [x, y] = loaderCurvePoint(curve, lengths, 0.25)
    for (const share of [1.25, -0.75]) {
      const [againX, againY] = loaderCurvePoint(curve, lengths, share)
      expect(againX).toBeCloseTo(x, 6)
      expect(againY).toBeCloseTo(y, 6)
    }
  })
})

describe('loader motion', () => {
  it('morphs point to point over 520 ms with ease-out cubic', () => {
    const motion = createLoaderMotion('thinking', false)
    const from = loaderStateCurve('thinking')
    const to = loaderStateCurve('working')
    setLoaderMotionState(motion, 'working')
    run(motion, 260)
    const share = easeOutCubic(260 / LOADER_MORPH_MS)
    expect(motion.curve[40]).toBeCloseTo(from[40]! + (to[40]! - from[40]!) * share, 4)
    run(motion, 270)
    expect(motion.morph).toBeNull()
    expect(Array.from(motion.curve)).toEqual(Array.from(to))
  })

  it('starts a morph interrupted midway from the shape on screen', () => {
    const motion = createLoaderMotion('thinking', false)
    setLoaderMotionState(motion, 'working')
    run(motion, 100)
    const shown = Array.from(motion.curve)
    setLoaderMotionState(motion, 'waiting')
    stepLoaderMotion(motion, 0)
    expect(Array.from(motion.curve)).toEqual(shown)
  })

  it('eases the pace toward the new state instead of switching it', () => {
    const motion = createLoaderMotion('thinking', false)
    setLoaderMotionState(motion, 'working')
    stepLoaderMotion(motion, 0.01)
    expect(motion.pace.speed).toBeCloseTo(60 + (96 - 60) * 0.07, 6)
    run(motion, 2000)
    expect(motion.pace.speed).toBeCloseTo(LOADER_PACE.working.speed, 2)
    expect(motion.pace.spin).toBeCloseTo(LOADER_PACE.working.spin, 2)
  })

  it('comes to rest upright once it no longer turns', () => {
    const motion = createLoaderMotion('working', false)
    run(motion, 1500)
    setLoaderMotionState(motion, 'waiting')
    run(motion, 5000)
    const quarter = Math.PI / 2
    expect(Math.abs(motion.angle / quarter - Math.round(motion.angle / quarter))).toBeLessThan(0.01)
  })

  it('fades, writes the tick, then stops asking for frames', () => {
    const motion = createLoaderMotion('working', false)
    setLoaderMotionState(motion, 'done')
    expect(motion.mark).toBe('tick')
    expect(loaderMarkProgress(motion)).toBe(0)
    run(motion, 300)
    expect(motion.visibility).toBe(0)
    expect(loaderMarkProgress(motion)).toBeGreaterThan(0)
    expect(loaderMotionActive(motion)).toBe(true)
    run(motion, 400)
    expect(loaderMarkProgress(motion)).toBe(1)
    expect(loaderMotionActive(motion)).toBe(false)
    expect(loaderShakeOffset(motion)).toBe(0)
  })

  it('shakes a drawn cross sideways, then settles, and goes back to thinking', () => {
    const motion = createLoaderMotion('working', false)
    setLoaderMotionState(motion, 'error')
    run(motion, 560)
    expect(loaderShakeOffset(motion)).toBeCloseTo(0, 3)
    motion.settledMs = 140 + 420 + 1000 / 28
    expect(loaderShakeOffset(motion)).toBeCloseTo(1.6 * Math.exp(-7 / 28), 6)
    run(motion, 1500)
    expect(loaderMotionActive(motion)).toBe(false)
    setLoaderMotionState(motion, 'thinking')
    expect(loaderMotionActive(motion)).toBe(true)
    run(motion, 600)
    expect([motion.markVisibility, motion.visibility]).toEqual([0, 1])
  })

  it('writes no mark for a stopped turn', () => {
    const motion = createLoaderMotion('working', false)
    setLoaderMotionState(motion, 'stopped')
    run(motion, 300)
    expect([motion.mark, motion.visibility, loaderMotionActive(motion)]).toEqual([null, 0, false])
  })

  it('mounts an ended turn with its mark already drawn', () => {
    const motion = createLoaderMotion('done', false)
    expect(loaderMarkProgress(motion)).toBe(1)
    expect(loaderMotionActive(motion)).toBe(false)
  })

  it('holds each shape still under reduced motion, with no morph, write or shake', () => {
    const motion = createLoaderMotion('thinking', true)
    stepLoaderMotion(motion, 0)
    const { head } = motion
    setLoaderMotionState(motion, 'working')
    stepLoaderMotion(motion, 0.5)
    expect(motion.morph).toBeNull()
    expect(Array.from(motion.curve)).toEqual(Array.from(loaderStateCurve('working')))
    expect([motion.head, motion.angle]).toEqual([head, 0])
    setLoaderMotionState(motion, 'error')
    stepLoaderMotion(motion, 0)
    expect([loaderMarkProgress(motion), loaderShakeOffset(motion)]).toEqual([1, 0])
    expect(loaderMotionActive(motion)).toBe(false)
  })
})

describe('loader paint', () => {
  const ink = { surface: [255, 255, 255], ink: [0, 0, 0] } as const

  it('mixes ink into the surface as an opaque colour', () => {
    expect(mixLoaderInk(ink, 0.16)).toBe('rgb(214, 214, 214)')
    expect(mixLoaderInk({ surface: [10, 20, 30], ink: [250, 240, 230] }, 1)).toBe(
      'rgb(250, 240, 230)'
    )
  })

  it('grows the trail from the guide to a full, 5.2-unit head', () => {
    expect([loaderTrailTone(0), loaderTrailTone(1)]).toEqual([0.16, 1])
    expect(loaderTrailTone(0.5)).toBeCloseTo(0.16 + 0.84 * 0.5 ** 1.6, 10)
    expect(loaderTrailWidth(0)).toBe(2.8)
    expect(loaderTrailWidth(1)).toBeCloseTo(5.2, 10)
    expect(loaderTrailWidth(0.5)).toBeCloseTo(2.8 + 2.4 * 0.5 ** 1.1, 10)
  })

  function paintedPoints(motion: LoaderMotion): { points: number[][]; styles: string[] } {
    const points: number[][] = []
    const styles: string[] = []
    const context: Parameters<typeof paintLoader>[0] = {
      setTransform() {},
      clearRect() {},
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      beginPath() {},
      closePath() {},
      stroke() {
        styles.push(String(this.strokeStyle))
      },
      moveTo: (x: number, y: number) => points.push([x, y]),
      lineTo: (x: number, y: number) => points.push([x, y]),
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter'
    }
    paintLoader(context, 42, motion, ink)
    return { points, styles }
  }

  it('never strokes with alpha', () => {
    const { styles } = paintedPoints(createLoaderMotion('thinking', false))
    expect(styles.length).toBeGreaterThan(8)
    expect(styles.every((style) => /^rgb\(\d+, \d+, \d+\)$/.test(style))).toBe(true)
  })

  it('draws exactly the tick and the cross once settled', () => {
    expect(paintedPoints(createLoaderMotion('done', true)).points).toEqual(LOADER_TICK[0])
    expect(paintedPoints(createLoaderMotion('error', true)).points).toEqual(LOADER_CROSS.flat())
  })
})
