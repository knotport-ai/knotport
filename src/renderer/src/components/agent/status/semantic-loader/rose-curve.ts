import {
  LOADER_CURVE_POINTS,
  LOADER_RADIUS_UNITS,
  LOADER_ROSE_K,
  type LoaderLiveState
} from './semantic-loader-tokens'

/** Dense enough that evening the points out by length moves none by a visible amount. */
const DENSE_SAMPLES = 3600

/** Points of a closed curve as [x0, y0, x1, y1, …], centred on the origin. */
export type LoaderCurve = Float64Array

function denseRose(k: number): LoaderCurve {
  // An odd k closes in half a turn; a full one would draw it twice.
  const period = k % 2 === 1 ? Math.PI : Math.PI * 2
  const dense = new Float64Array(DENSE_SAMPLES * 2)
  for (let i = 0; i < DENSE_SAMPLES; i++) {
    const theta = (period * i) / DENSE_SAMPLES
    const radius = LOADER_RADIUS_UNITS * Math.cos(k * theta)
    // The first petal points up.
    dense[2 * i] = radius * Math.sin(theta)
    dense[2 * i + 1] = -radius * Math.cos(theta)
  }
  return dense
}

/** Length along the closed curve up to each point; the last entry is the whole lap. */
export function measureLoaderCurve(curve: LoaderCurve, into?: Float64Array): Float64Array {
  const count = curve.length / 2
  const lengths = into ?? new Float64Array(count + 1)
  lengths[0] = 0
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    lengths[i + 1] =
      lengths[i]! +
      Math.hypot(curve[2 * next]! - curve[2 * i]!, curve[2 * next + 1]! - curve[2 * i + 1]!)
  }
  return lengths
}

/** The point a share of the lap along the curve, wrapping past either end. */
export function loaderCurvePoint(
  curve: LoaderCurve,
  lengths: Float64Array,
  share: number
): [number, number] {
  const count = curve.length / 2
  const distance = (((share % 1) + 1) % 1) * lengths[count]!
  let low = 0
  let high = count
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (lengths[middle]! <= distance) {
      low = middle
    } else {
      high = middle
    }
  }
  const span = lengths[low + 1]! - lengths[low]!
  const part = span > 0 ? (distance - lengths[low]!) / span : 0
  const next = (low + 1) % count
  const x = curve[2 * low]!
  const y = curve[2 * low + 1]!
  return [x + (curve[2 * next]! - x) * part, y + (curve[2 * next + 1]! - y) * part]
}

/** r = 26 cos(kθ), as points evenly spaced along its length. */
export function roseCurve(k: number): LoaderCurve {
  const dense = denseRose(k)
  const lengths = measureLoaderCurve(dense)
  const curve = new Float64Array(LOADER_CURVE_POINTS * 2)
  for (let i = 0; i < LOADER_CURVE_POINTS; i++) {
    const [x, y] = loaderCurvePoint(dense, lengths, i / LOADER_CURVE_POINTS)
    curve[2 * i] = x
    curve[2 * i + 1] = y
  }
  return curve
}

const curves = new Map<LoaderLiveState, LoaderCurve>()

export function loaderStateCurve(state: LoaderLiveState): LoaderCurve {
  let curve = curves.get(state)
  if (!curve) {
    curve = roseCurve(LOADER_ROSE_K[state])
    curves.set(state, curve)
  }
  return curve
}
