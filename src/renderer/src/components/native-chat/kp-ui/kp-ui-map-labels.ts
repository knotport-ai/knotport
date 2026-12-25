// Where each stop's name goes on a map: beside its pin, clear of the other pins and names, of the
// zoom buttons, and of the route where a clear spot exists.
import type { KpUiMapPoint } from '../../../../../shared/kp-ui/figures/kp-ui-map-geometry'
import { kpUiTextWidth } from './kp-ui-canvas-space'

export const KP_UI_MAP_PIN = 9
export const KP_UI_MAP_PICKED_PIN = 11
export const KP_UI_MAP_LABEL = 11
const CONTROLS = { width: 44, height: 108 }

export type KpUiMapLabelStop = {
  readonly id: string
  readonly label: string
  readonly at: KpUiMapPoint
}
export type KpUiMapLabel = {
  readonly x: number
  readonly y: number
  readonly anchor: 'start' | 'end'
}
type Box = {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** Whether the segment from `a` to `b` passes through `box` (Liang-Barsky clipping). */
function crosses(box: Box, a: KpUiMapPoint, b: KpUiMapPoint): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let enter = 0
  let leave = 1
  for (const [p, q] of [
    [-dx, a.x - box.left],
    [dx, box.right - a.x],
    [-dy, a.y - box.top],
    [dy, box.bottom - a.y]
  ] as const) {
    if (p === 0) {
      if (q < 0) {
        return false
      }
    } else if (p < 0) {
      enter = Math.max(enter, q / p)
    } else {
      leave = Math.min(leave, q / p)
    }
  }
  return enter <= leave
}

/**
 * Each name right, left, above or below its pin, in that order of preference, kept only where it
 * hides no other name or pin. With a route, a spot off the line wins over one on it. The picked
 * stop is named first and always.
 */
export function placeKpUiMapLabels(
  stops: readonly KpUiMapLabelStop[],
  picked: string | null,
  size: { readonly width: number; readonly height: number },
  route: boolean
): Map<string, KpUiMapLabel> {
  const { width, height } = size
  const pins: Box[] = stops.map(({ at }) => ({
    left: at.x - KP_UI_MAP_PIN,
    top: at.y - KP_UI_MAP_PIN,
    right: at.x + KP_UI_MAP_PIN,
    bottom: at.y + KP_UI_MAP_PIN
  }))
  const legs = route
    ? stops.flatMap((stop, index) => {
        const next = stops[index + 1]
        return next ? [[stop.at, next.at] as const] : []
      })
    : []
  const taken: Box[] = [
    { left: width - CONTROLS.width, top: 0, right: width, bottom: CONTROLS.height }
  ]
  const placed = new Map<string, KpUiMapLabel>()
  const ordered = stops
    .map((stop, order) => ({ stop, order }))
    .toSorted((a, b) => Number(b.stop.id === picked) - Number(a.stop.id === picked))
  for (const { stop, order } of ordered) {
    if (!stop.label) {
      continue
    }
    const across = kpUiTextWidth(stop.label, KP_UI_MAP_LABEL) + 4
    const tall = KP_UI_MAP_LABEL * 1.4
    const pin = stop.id === picked ? KP_UI_MAP_PICKED_PIN : KP_UI_MAP_PIN
    const { x, y } = stop.at
    const spot = (left: number, top: number, at: number, anchor: KpUiMapLabel['anchor']) => ({
      box: { left, top, right: left + across, bottom: top + tall },
      label: { x: at, y: top + KP_UI_MAP_LABEL * 1.06, anchor }
    })
    // Above and below, a name is centred on its pin, slid along to stay inside the map.
    const centred = Math.max(2, Math.min(width - 2 - across, x - across / 2))
    const spots = [
      spot(x + pin + 5, y - tall / 2, x + pin + 5, 'start'),
      spot(x - pin - 5 - across, y - tall / 2, x - pin - 5, 'end'),
      spot(centred, y - pin - 2 - tall, centred + 2, 'start'),
      spot(centred, y + pin + 2, centred + 2, 'start')
    ]
    const inside = (box: Box): boolean =>
      box.left >= 2 && box.right <= width - 2 && box.top >= 2 && box.bottom <= height - 2
    const free = (box: Box): boolean =>
      inside(box) &&
      !taken.some((other) => overlaps(box, other)) &&
      !pins.some((other, index) => index !== order && overlaps(box, other))
    const offRoute = (box: Box): boolean => !legs.some(([a, b]) => crosses(box, a, b))
    const chosen =
      spots.find(({ box }) => free(box) && offRoute(box)) ??
      spots.find(({ box }) => free(box)) ??
      (stop.id === picked ? (spots.find(({ box }) => inside(box)) ?? spots[0]) : undefined)
    if (chosen) {
      taken.push(chosen.box)
      placed.set(stop.id, chosen.label)
    }
  }
  return placed
}
