// The snowbank on the composer card's bottom rim, drawn for the card's width. Its underside is the
// card's own bottom contour (the 22px corner arcs and the straight edge between them), so the snow
// never reaches past the card. The bank fills the card's 9px bottom padding under its controls:
// along the straight edge its crest rolls in gentle drifts, and round each corner it thins smoothly
// to nothing, meeting the card's outline tangentially where the arc leaves the padding.

/** The card's corner radius (`rounded-[22px]`). */
export const SNOWBANK_RADIUS = 22
/** The card's bottom padding (`pb-[9px]`), which nothing but the snow occupies. */
export const SNOWBANK_HEIGHT = 9
/** The snow's depth where each corner meets the straight edge, and between drifts. */
const BASE_DEPTH = 4.2
/** About how wide one drift is; the straight edge holds a whole number of them. */
const DRIFT_SPAN = 150
// Each drift's height, so neighbours differ; at most 7.6px deep, under the 9px padding.
const DRIFT_SCALES = [1, 0.82, 1.05, 0.9, 0.97, 0.86]

export type SnowbankPoint = { x: number; y: number }

export type SnowbankGeometry = {
  width: number
  /** The snow: the crest, then back along the card's bottom contour. */
  body: string
  /** The crest alone, from the left corner's tip to the right corner's. */
  crest: string
  /** The crest's points, left to right (y measured down from the top of the padding). */
  crestPoints: SnowbankPoint[]
  /** Where the arcs leave the padding: the crest's two ends, both on the card's outline. */
  tips: [SnowbankPoint, SnowbankPoint]
  /** Ice glints just under the crest, along the straight edge. */
  glints: SnowbankPoint[]
  /** Each drift's peak, where the wind lifts a wisp of snow. */
  peaks: SnowbankPoint[]
}

function smoothstep(value: number): number {
  const clamped = Math.min(1, Math.max(0, value))
  return clamped * clamped * (3 - 2 * clamped)
}

/** One drift's extra depth over a turn: zero, and flat, at both ends so drifts join smoothly. */
function driftRise(turn: number): number {
  const lift = 1 - Math.cos(turn)
  return 1.5 * lift + 0.45 * Math.sin(turn) * lift
}

/** The angle (from straight down, towards the card's side) where a corner arc leaves the padding. */
const TIP_ANGLE = Math.acos((SNOWBANK_RADIUS - SNOWBANK_HEIGHT) / SNOWBANK_RADIUS)

function round(value: number): number {
  return Math.round(value * 100) / 100
}

export function snowbankGeometry(width: number): SnowbankGeometry {
  const radius = SNOWBANK_RADIUS
  const height = SNOWBANK_HEIGHT
  const straight = Math.max(0, width - 2 * radius)
  const drifts = Math.max(1, Math.round(straight / DRIFT_SPAN))
  const span = straight / drifts
  const depthAt = (x: number): number => {
    const along = Math.min(straight, Math.max(0, x - radius))
    const index = Math.min(drifts - 1, Math.floor(along / span))
    const turn = (2 * Math.PI * (along - index * span)) / span
    return BASE_DEPTH + (DRIFT_SCALES[index % DRIFT_SCALES.length] ?? 1) * driftRise(turn)
  }

  // A corner, from its tip down to the straight edge: the arc's angle runs from the tip to straight
  // down, and the snow deepens from nothing to the base depth with no kink at either end.
  const cornerSteps = 14
  const corner = (side: -1 | 1): SnowbankPoint[] =>
    Array.from({ length: cornerSteps + 1 }, (_, step) => {
      const angle = TIP_ANGLE * (1 - step / cornerSteps)
      const depth = BASE_DEPTH * smoothstep(step / cornerSteps)
      const reach = radius - depth
      const centerX = side < 0 ? radius : width - radius
      return {
        x: round(centerX + side * reach * Math.sin(angle)),
        y: round(height - radius + reach * Math.cos(angle))
      }
    })

  const middleSteps = Math.max(2, Math.round(straight / 3))
  const middle = Array.from({ length: middleSteps - 1 }, (_, step) => {
    const x = radius + ((step + 1) * straight) / middleSteps
    return { x: round(x), y: round(height - depthAt(x)) }
  })
  const left = corner(-1)
  const right = corner(1).toReversed()
  const crestPoints = [...left, ...middle, ...right]
  // Where each arc meets the top of the padding; the corners above draw their first point there.
  const inset = round(radius - radius * Math.sin(TIP_ANGLE))
  const tips: [SnowbankPoint, SnowbankPoint] = [
    { x: inset, y: 0 },
    { x: round(width - inset), y: 0 }
  ]

  const crest = `M${crestPoints.map((point) => `${point.x} ${point.y}`).join(' L')}`
  // Back along the card's contour: down the right arc, along the bottom, up the left arc.
  const body =
    `${crest} A${radius} ${radius} 0 0 1 ${round(width - radius)} ${height}` +
    ` L${radius} ${height} A${radius} ${radius} 0 0 1 ${tips[0].x} ${tips[0].y} Z`

  const glints: SnowbankPoint[] = []
  const peaks: SnowbankPoint[] = []
  for (let index = 0; index < drifts; index += 1) {
    const start = radius + index * span
    for (const [offset, at] of [
      [0, 0.2],
      [1, 0.5],
      [2, 0.78]
    ] as const) {
      const x = start + span * (at + (((index * 7 + offset * 3) % 5) - 2) * 0.015)
      glints.push({ x: round(x), y: round(height - depthAt(x) + 1.6) })
    }
    const peak = start + span * 0.43
    peaks.push({ x: round(peak), y: round(height - depthAt(peak)) })
  }
  return { width, body, crest, crestPoints, tips, glints, peaks }
}

/** The snow as a CSS mask, so the shimmer sweeping across it stays inside the snow. */
export function snowbankMask(geometry: SnowbankGeometry): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${geometry.width}' height='${SNOWBANK_HEIGHT}'>` +
    `<path d='${geometry.body}'/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
