// Where a Map's stops fall, drawn without tiles. Places are projected the way web maps project them,
// onto a world one unit wide, and a view says which part of that world fills the frame.
import type { KpUiPaint } from '../document/kp-ui-drawing-catalog'

export type KpUiMapPoint = { readonly x: number; readonly y: number }

/** `x` and `y` are the world point at the middle of the frame; `scale` is pixels per world. */
export type KpUiMapView = { readonly x: number; readonly y: number; readonly scale: number }

/** A whole world 512 pixels wide, out to a single street. */
export const KP_UI_MAP_LEAST_SCALE = 512
export const KP_UI_MAP_MOST_SCALE = 256 * 2 ** 18
/** Fitting stops never zooms past a few blocks, and a single stop shows its neighbourhood. */
const FIT_MOST_SCALE = 256 * 2 ** 16
const ONE_PLACE_SCALE = 256 * 2 ** 14
const EARTH_METRES = 40_075_016.686

export function projectKpUiPlace(lat: number, lng: number): KpUiMapPoint {
  const sin = Math.sin((lat * Math.PI) / 180)
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}

function latitudeOf(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI
}

function clampScale(scale: number): number {
  return Math.min(KP_UI_MAP_MOST_SCALE, Math.max(KP_UI_MAP_LEAST_SCALE, scale))
}

function settle(view: KpUiMapView): KpUiMapView {
  return { x: view.x, y: Math.min(1, Math.max(0, view.y)), scale: clampScale(view.scale) }
}

/** The view that shows every point with `pad` pixels to spare on each side. */
export function fitKpUiMapView(
  points: readonly KpUiMapPoint[],
  width: number,
  height: number,
  pad = 40
): KpUiMapView {
  if (points.length === 0) {
    return { x: 0.5, y: 0.5, scale: Math.max(KP_UI_MAP_LEAST_SCALE, width) }
  }
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const [left, right] = [Math.min(...xs), Math.max(...xs)]
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
  const room = (size: number, span: number): number =>
    span > 0 ? Math.max(1, size - pad * 2) / span : Number.POSITIVE_INFINITY
  const scale = Math.min(room(width, right - left), room(height, bottom - top))
  return settle({
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    scale: Number.isFinite(scale) ? Math.min(scale, FIT_MOST_SCALE) : ONE_PLACE_SCALE
  })
}

export function kpUiMapToScreen(
  view: KpUiMapView,
  width: number,
  height: number,
  point: KpUiMapPoint
): KpUiMapPoint {
  return {
    x: (point.x - view.x) * view.scale + width / 2,
    y: (point.y - view.y) * view.scale + height / 2
  }
}

export function panKpUiMap(view: KpUiMapView, dx: number, dy: number): KpUiMapView {
  return settle({ x: view.x - dx / view.scale, y: view.y - dy / view.scale, scale: view.scale })
}

/** Zooms by `factor` and keeps the world under the screen point (`sx`, `sy`) where it was. */
export function zoomKpUiMapAt(
  view: KpUiMapView,
  width: number,
  height: number,
  factor: number,
  sx = width / 2,
  sy = height / 2
): KpUiMapView {
  const scale = clampScale(view.scale * factor)
  const x = view.x + (sx - width / 2) / view.scale
  const y = view.y + (sy - height / 2) / view.scale
  return settle({ x: x - (sx - width / 2) / scale, y: y - (sy - height / 2) / scale, scale })
}

/** Moves the view the least needed to bring `point` at least `pad` pixels inside the frame. */
export function revealKpUiMapPoint(
  view: KpUiMapView,
  width: number,
  height: number,
  point: KpUiMapPoint,
  pad = 32
): KpUiMapView {
  const at = kpUiMapToScreen(view, width, height, point)
  const shift = (value: number, size: number): number =>
    value < pad ? value - pad : value > size - pad ? value - (size - pad) : 0
  const [dx, dy] = [shift(at.x, width), shift(at.y, height)]
  return dx === 0 && dy === 0 ? view : panKpUiMap(view, -dx, -dy)
}

function niceStep(most: number): number {
  const power = 10 ** Math.floor(Math.log10(most))
  return [5, 2, 1].map((digit) => digit * power).find((step) => step <= most) ?? power
}

/** A scale bar at most `longest` pixels: its length and what it reads, in metres or kilometres. */
export function kpUiMapScaleBar(
  view: KpUiMapView,
  longest = 96
): { readonly pixels: number; readonly label: string } {
  const metresPerPixel =
    (EARTH_METRES * Math.cos((latitudeOf(view.y) * Math.PI) / 180)) / view.scale
  const metres = niceStep(metresPerPixel * longest)
  return {
    pixels: metres / metresPerPixel,
    label: metres >= 1000 ? `${metres / 1000} km` : `${metres} m`
  }
}

/** Faint lines of longitude and latitude, about `across` pixels apart, for a sense of distance. */
export function kpUiMapGraticule(
  view: KpUiMapView,
  width: number,
  height: number,
  across = 96
): { readonly xs: readonly number[]; readonly ys: readonly number[] } {
  const degrees = niceStep((across / view.scale) * 360)
  const lines = (low: number, high: number): number[] => {
    const result: number[] = []
    for (
      let at = Math.ceil(low / degrees) * degrees;
      at <= high && result.length < 40;
      at += degrees
    ) {
      result.push(at)
    }
    return result
  }
  const west = (view.x - width / 2 / view.scale) * 360 - 180
  const east = (view.x + width / 2 / view.scale) * 360 - 180
  const north = latitudeOf(view.y - height / 2 / view.scale)
  const south = latitudeOf(view.y + height / 2 / view.scale)
  const toScreen = (point: KpUiMapPoint): KpUiMapPoint =>
    kpUiMapToScreen(view, width, height, point)
  return {
    xs: lines(west, east).map((lng) => toScreen(projectKpUiPlace(0, lng)).x),
    ys: lines(Math.max(south, -85), Math.min(north, 85)).map(
      (lat) => toScreen(projectKpUiPlace(lat, 0)).y
    )
  }
}

const CATEGORY_PAINTS: readonly (readonly [RegExp, KpUiPaint])[] = [
  [/food|eat|restaurant|cafe|coffee|bar|drink|dining|lunch|dinner|breakfast/, 'amber'],
  [/sight|see|landmark|view|attraction|tour/, 'blue'],
  [/museum|culture|art|history|temple|church|gallery/, 'violet'],
  [/nature|park|hike|beach|outdoor|garden|trail/, 'green'],
  [/shop|market|store|mall/, 'pink'],
  [/stay|hotel|lodging|hostel|home|sleep/, 'ink'],
  [/transit|station|airport|train|bus|ferry|metro|port/, 'muted']
]
const SPARE_PAINTS: readonly KpUiPaint[] = ['blue', 'green', 'amber', 'violet', 'pink']

/** The colour of a stop's pin: a common kind by its name, any other kind by a steady hash. */
export function kpUiMapCategoryPaint(category: string | null): KpUiPaint {
  if (category === null) {
    return 'accent'
  }
  const named = CATEGORY_PAINTS.find(([pattern]) => pattern.test(category))
  if (named) {
    return named[1]
  }
  let hash = 0
  for (const char of category) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003
  }
  return SPARE_PAINTS[hash % SPARE_PAINTS.length] ?? 'accent'
}
