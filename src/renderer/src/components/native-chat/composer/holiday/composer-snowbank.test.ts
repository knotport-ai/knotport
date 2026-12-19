import { describe, expect, it } from 'vitest'
import {
  SNOWBANK_HEIGHT,
  SNOWBANK_RADIUS,
  snowbankGeometry,
  snowbankMask,
  type SnowbankPoint
} from './composer-snowbank'

// The snowbank lies inside the card's bottom padding (y runs down from the padding's top, so the
// card's bottom edge is y = 9) and under the card's own bottom contour: 22px corner arcs centred
// 22px in from each side and 22px up from the bottom.
const R = SNOWBANK_RADIUS
const H = SNOWBANK_HEIGHT
const WIDTHS = [120, 320, 742, 1400]
const EPSILON = 0.02

/** How far a point lies past the card's outline (0 or less is inside). */
function pastOutline(point: SnowbankPoint, width: number): number {
  const centreY = H - R
  if (point.x < R) {
    return Math.hypot(point.x - R, point.y - centreY) - R
  }
  if (point.x > width - R) {
    return Math.hypot(point.x - (width - R), point.y - centreY) - R
  }
  return point.y - H
}

describe.each(WIDTHS)('a %dpx card', (width) => {
  const geometry = snowbankGeometry(width)

  it('never reaches past the card: every crest point is inside its outline and its padding', () => {
    for (const point of geometry.crestPoints) {
      expect(point.x).toBeGreaterThanOrEqual(0)
      expect(point.x).toBeLessThanOrEqual(width)
      expect(point.y).toBeGreaterThanOrEqual(0)
      expect(point.y).toBeLessThanOrEqual(H)
      expect(pastOutline(point, width)).toBeLessThanOrEqual(EPSILON)
    }
    for (const point of [...geometry.glints, ...geometry.peaks]) {
      expect(point.x).toBeGreaterThan(R)
      expect(point.x).toBeLessThan(width - R)
    }
  })

  it('closes the snow along the card contour itself, so no gap opens at the card edge', () => {
    const [left, right] = geometry.tips
    // The crest ends where each corner arc meets the top of the padding, on the outline.
    const inset = R - Math.sqrt(R * R - (R - H) ** 2)
    expect(left).toEqual({ x: Math.round(inset * 100) / 100, y: 0 })
    expect(right.x).toBeCloseTo(width - inset, 1)
    expect(right.y).toBe(0)
    expect(geometry.crestPoints[0]).toEqual(left)
    expect(geometry.crestPoints.at(-1)).toEqual(right)
    expect(Math.abs(pastOutline(left, width))).toBeLessThanOrEqual(EPSILON)
    expect(Math.abs(pastOutline(right, width))).toBeLessThanOrEqual(EPSILON)
    // Back from the right tip: down the right arc, along the bottom edge, up the left arc.
    expect(geometry.body).toContain(`A${R} ${R} 0 0 1 ${width - R} ${H} L${R} ${H}`)
    expect(geometry.body).toMatch(new RegExp(`A${R} ${R} 0 0 1 ${left.x} ${left.y} Z$`))
  })

  it('thins smoothly to nothing round each corner and joins the straight edge without a kink', () => {
    const points = geometry.crestPoints
    // Depth: the distance in from the card's outline along the corner's radius.
    const cornerDepths = points
      .filter((point) => point.x < R)
      .map((point) => -pastOutline(point, width))
    expect(cornerDepths[0]).toBeCloseTo(0, 1)
    expect(cornerDepths[1]).toBeLessThan(0.2)
    for (let index = 1; index < cornerDepths.length; index += 1) {
      expect(cornerDepths[index]!).toBeGreaterThanOrEqual(cornerDepths[index - 1]! - EPSILON)
    }
    // Both corners are mirror images, so the two seams match.
    const count = cornerDepths.length + 1
    for (let index = 0; index < count; index += 1) {
      const left = points[index]!
      const right = points[points.length - 1 - index]!
      expect(right.x).toBeCloseTo(width - left.x, 1)
      expect(right.y).toBeCloseTo(left.y, 1)
    }
    // Where each arc meets the straight edge the crest runs level.
    const join = points.findIndex((point) => point.x >= R)
    expect(Math.abs(points[join + 1]!.y - points[join]!.y)).toBeLessThan(0.1)
    expect(Math.abs(points[join]!.y - points[join - 1]!.y)).toBeLessThan(0.1)
  })

  it('rolls in drifts deep enough to read as snow yet clear of the controls above the padding', () => {
    const straight = geometry.crestPoints.filter((point) => point.x >= R && point.x <= width - R)
    const depths = straight.map((point) => H - point.y)
    expect(Math.min(...depths)).toBeGreaterThanOrEqual(4)
    // Under 8px deep even with the 0.8px edge line, so a 1px gap stays below every control.
    expect(Math.max(...depths) + 0.4).toBeLessThanOrEqual(H - 1)
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(2)
  })

  it('masks the shimmer with the same snow, at the card width', () => {
    const mask = decodeURIComponent(snowbankMask(geometry))
    expect(mask).toContain(`width='${width}' height='${H}'`)
    expect(mask).toContain(geometry.body)
  })
})
