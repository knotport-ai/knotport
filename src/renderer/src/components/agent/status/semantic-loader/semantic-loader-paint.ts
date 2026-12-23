import { loaderCurvePoint } from './rose-curve'
import { loaderMarkProgress, loaderShakeOffset, type LoaderMotion } from './semantic-loader-motion'
import {
  LOADER_BOX_UNITS,
  LOADER_CROSS,
  LOADER_GUIDE_TONE,
  LOADER_GUIDE_WIDTH,
  LOADER_HEAD_WIDTH,
  LOADER_MARK_WIDTH,
  LOADER_TICK,
  LOADER_TONE_CURVE,
  LOADER_WIDTH_CURVE
} from './semantic-loader-tokens'

export type LoaderRgb = readonly [number, number, number]
export type LoaderInk = { surface: LoaderRgb; ink: LoaderRgb }

const TRAIL_SEGMENT_UNITS = 0.6
const VISIBLE_TONE = 0.004

/** An opaque mix of ink on surface: overlapping segments of an alpha stroke would show as beads. */
export function mixLoaderInk({ surface, ink }: LoaderInk, tone: number): string {
  const share = Math.min(1, Math.max(0, tone))
  const channel = (index: 0 | 1 | 2): number =>
    Math.round(surface[index] + (ink[index] - surface[index]) * share)
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`
}

/** Tone along the trail, from the guide's own at the tail to full ink at the head. */
export function loaderTrailTone(share: number, guide = 1): number {
  const floor = LOADER_GUIDE_TONE * guide
  return floor + (1 - floor) * share ** LOADER_TONE_CURVE
}

export function loaderTrailWidth(share: number): number {
  return LOADER_GUIDE_WIDTH + (LOADER_HEAD_WIDTH - LOADER_GUIDE_WIDTH) * share ** LOADER_WIDTH_CURVE
}

/** The part of a 2D canvas the loader draws with. */
type LoaderPaintContext = Pick<
  CanvasRenderingContext2D,
  | 'setTransform'
  | 'clearRect'
  | 'save'
  | 'restore'
  | 'translate'
  | 'rotate'
  | 'beginPath'
  | 'closePath'
  | 'moveTo'
  | 'lineTo'
  | 'stroke'
  | 'strokeStyle'
  | 'lineWidth'
  | 'lineCap'
  | 'lineJoin'
>

function paintRose(context: LoaderPaintContext, motion: LoaderMotion, ink: LoaderInk): void {
  const { curve, lengths, pace, visibility } = motion
  context.save()
  context.translate(LOADER_BOX_UNITS / 2, LOADER_BOX_UNITS / 2)
  context.rotate(motion.angle)
  context.beginPath()
  context.moveTo(curve[0]!, curve[1]!)
  for (let i = 2; i < curve.length; i += 2) {
    context.lineTo(curve[i]!, curve[i + 1]!)
  }
  context.closePath()
  context.lineWidth = LOADER_GUIDE_WIDTH
  context.strokeStyle = mixLoaderInk(ink, LOADER_GUIDE_TONE * pace.guide * visibility)
  context.stroke()

  const segments = Math.max(8, Math.ceil((pace.trail * lengths.at(-1)!) / TRAIL_SEGMENT_UNITS))
  let previous = loaderCurvePoint(curve, lengths, motion.head - pace.trail)
  for (let i = 1; i <= segments; i++) {
    const share = i / segments
    const point = loaderCurvePoint(curve, lengths, motion.head - pace.trail * (1 - share))
    context.beginPath()
    context.moveTo(previous[0], previous[1])
    context.lineTo(point[0], point[1])
    context.lineWidth = loaderTrailWidth(share)
    context.strokeStyle = mixLoaderInk(ink, loaderTrailTone(share, pace.guide) * visibility)
    context.stroke()
    previous = point
  }
  context.restore()
}

function paintMark(context: LoaderPaintContext, motion: LoaderMotion, ink: LoaderInk): void {
  const strokes = motion.mark === 'tick' ? LOADER_TICK : LOADER_CROSS
  const strokeLength = (stroke: (typeof strokes)[number]): number =>
    stroke
      .slice(1)
      .reduce(
        (sum, point, index) =>
          sum + Math.hypot(point[0] - stroke[index]![0], point[1] - stroke[index]![1]),
        0
      )
  const shake = loaderShakeOffset(motion)
  // Written stroke by stroke: the second line of the cross starts once the first is down.
  let left =
    strokes.reduce((sum, stroke) => sum + strokeLength(stroke), 0) * loaderMarkProgress(motion)
  context.lineWidth = LOADER_MARK_WIDTH
  context.strokeStyle = mixLoaderInk(ink, motion.markVisibility)
  for (const stroke of strokes) {
    if (left <= 0) {
      return
    }
    context.beginPath()
    context.moveTo(stroke[0]![0] + shake, stroke[0]![1])
    for (let i = 1; i < stroke.length && left > 0; i++) {
      const [fromX, fromY] = stroke[i - 1]!
      const [toX, toY] = stroke[i]!
      const length = Math.hypot(toX - fromX, toY - fromY)
      const part = Math.min(1, left / length)
      context.lineTo(fromX + (toX - fromX) * part + shake, fromY + (toY - fromY) * part)
      left -= length
    }
    context.stroke()
  }
}

export function paintLoader(
  context: LoaderPaintContext,
  pixels: number,
  motion: LoaderMotion,
  ink: LoaderInk
): void {
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, pixels, pixels)
  const scale = pixels / LOADER_BOX_UNITS
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  if (motion.visibility > VISIBLE_TONE) {
    paintRose(context, motion, ink)
  }
  if (motion.mark !== null && motion.markVisibility > VISIBLE_TONE) {
    paintMark(context, motion, ink)
  }
}
