// A cylinder rolling about a horizontal axis, seen head-on: each message is one tick a fixed angle
// apart, so a tick at angle θ lands at y = R·sin θ and is foreshortened by cos θ.

const DEG = Math.PI / 180

export const DRUM_RADIUS_PX = 172
export const DRUM_STEP_DEG = 4.6
/** Ticks draw out to this half-angle, fading over the last `DRUM_FADE_DEG`. */
export const DRUM_EDGE_DEG = 70
export const DRUM_FADE_DEG = 11
/** Half-angle the active bar travels, like a scrollbar thumb over the whole chat. */
export const DRUM_BAR_RANGE_DEG = 58
export const DRUM_TICK_WIDTH_PX = 15
export const DRUM_TICK_HEIGHT_PX = 2.5
export const DRUM_BAR_WIDTH_PX = 24
export const DRUM_BAR_HEIGHT_PX = 3
/** One node per tick that can be in view at once, however long the chat is. */
export const DRUM_POOL_SIZE = 33

const VISIBLE_DEG = DRUM_EDGE_DEG + 0.5
const BAR_RANGE_SIN = Math.sin(DRUM_BAR_RANGE_DEG * DEG)
const CENTER_MIN = DRUM_BAR_RANGE_DEG / DRUM_STEP_DEG
/** A message never needs less than this much pointer travel, or a long chat's drag jumps rows. */
const MIN_PX_PER_MESSAGE = 1.5

/** Room above and below the drum for its search button and the two counts. */
export const DRUM_CAP_GAP_PX = 26
export const DRUM_COUNT_GAP_PX = 2
const DRUM_PANE_MARGIN_PX = 48
const DRUM_MIN_RADIUS_PX = 60

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

const smoothstep = (value: number): number => {
  const x = clamp(value, 0, 1)
  return x * x * (3 - 2 * x)
}

const fits = (count: number): boolean => count - 1 <= 2 * CENTER_MIN

/** The radius a pane has room for; null when it is too short for a drum. */
export function drumRadiusFor(paneHeight: number): number | null {
  const radius = Math.min(DRUM_RADIUS_PX, Math.floor(paneHeight / 2 - DRUM_PANE_MARGIN_PX))
  return radius < DRUM_MIN_RADIUS_PX ? null : radius
}

/** The index facing the viewer. It slides against `view`, so the drum stays full at both ends of a
 *  long chat while the bar still sits on its own tick; a short chat never rolls. */
export function drumCenter(view: number, count: number): number {
  if (fits(count)) {
    return (count - 1) / 2
  }
  const progress = clamp(view / (count - 1), 0, 1)
  return CENTER_MIN + progress * (count - 1 - 2 * CENTER_MIN)
}

export function drumBarTheta(view: number, count: number): number {
  return (view - drumCenter(view, count)) * DRUM_STEP_DEG
}

export function drumBarY(view: number, count: number, radius: number): number {
  return radius * Math.sin(drumBarTheta(view, count) * DEG)
}

/** The inverse of `drumBarY`: the index the bar would show at this height, with no hit testing. */
export function drumIndexAtY(y: number, count: number, radius: number): number {
  const theta = Math.asin(clamp(y / radius, -BAR_RANGE_SIN, BAR_RANGE_SIN)) / DEG
  const index = fits(count)
    ? theta / DRUM_STEP_DEG + (count - 1) / 2
    : ((theta / DRUM_BAR_RANGE_DEG + 1) * (count - 1)) / 2
  return clamp(index, 0, Math.max(0, count - 1))
}

/** Bar travel per message near `view`, for relative drags. */
export function drumPxPerMessage(view: number, count: number, radius: number): number {
  const step = fits(count) ? DRUM_STEP_DEG : (2 * DRUM_BAR_RANGE_DEG) / (count - 1)
  return Math.max(
    MIN_PX_PER_MESSAGE,
    radius * Math.cos(drumBarTheta(view, count) * DEG) * step * DEG
  )
}

/** Full speed up to 40px left of the axis, easing linearly to a quarter for fine scrubbing. */
export function drumScrubGain(pxLeftOfAxis: number): number {
  return clamp(1 - (pxLeftOfAxis - 40) / 140, 0.25, 1)
}

/** First and last tick in view, inclusive. */
export function drumVisibleRange(center: number, count: number): [number, number] {
  const reach = VISIBLE_DEG / DRUM_STEP_DEG
  return [Math.max(0, Math.ceil(center - reach)), Math.min(count - 1, Math.floor(center + reach))]
}

export type DrumTickTone = 'plain' | 'hit' | 'miss'
export type DrumTickPaint = { y: number; scaleX: number; scaleY: number; opacity: number }

/** `wake` 0..1 brightens the drum a little under the pointer. */
export function drumTick(
  index: number,
  center: number,
  radius: number,
  wake: number,
  tone: DrumTickTone
): DrumTickPaint {
  const theta = (index - center) * DRUM_STEP_DEG
  const cos = Math.cos(theta * DEG)
  const fade = smoothstep((DRUM_EDGE_DEG - Math.abs(theta)) / DRUM_FADE_DEG)
  const lift = 1 + 0.2 * wake
  const shade = tone === 'hit' ? 0.94 * cos ** 0.9 : (tone === 'miss' ? 0.3 : 1) * cos ** 1.7 * lift
  const width = DRUM_TICK_WIDTH_PX * (0.14 + 0.86 * cos) + (tone === 'hit' ? 1.5 * cos : 0)
  return {
    y: radius * Math.sin(theta * DEG),
    scaleX: width / DRUM_TICK_WIDTH_PX,
    scaleY: 0.82 + 0.18 * cos,
    opacity: clamp(shade * fade, 0, 1)
  }
}

export function drumBar(
  view: number,
  count: number,
  radius: number
): { y: number; scaleX: number } {
  const theta = drumBarTheta(view, count)
  return { y: radius * Math.sin(theta * DEG), scaleX: 0.7 + 0.3 * Math.cos(theta * DEG) }
}

export type DrumShape = { count: number; radius: number }
