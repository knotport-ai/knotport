// Knotport's pretzel knot (the Dock icon's rope) as a monochrome macOS menu bar template glyph.
// The rope makes two lobes, twists at the notch with the right strand on top, crosses again at the
// centre with the left arm on top, and rests both ends on the belly, like the app icon artwork.

export const MENU_BAR_ICON_SIZE_1X = 22
export const MENU_BAR_ICON_SIZE_2X = 44

type Point = readonly [number, number]
type Cubic = readonly [Point, Point, Point, Point]
// Polylines are flat [x0, y0, x1, y1, ...] arrays; the render runs once on the main thread, so the
// hot loops avoid tuple destructuring and per-point allocation.
type Polyline = Float64Array
type RopeHalf = Record<'arm' | 'eye' | 'lobeTop' | 'side' | 'belly', Polyline>

// Rope centreline in points on the 22pt canvas, from the left arm end to the belly bottom; the right half
// mirrors it. The glyph spans 18x16pt with its outer edges on whole points so 1x stays crisp.
const LEFT_HALF = {
  arm: [
    [6.56, 14.83],
    [7.98, 13.56],
    [9.48, 11.86],
    [11, 10.72]
  ],
  eye: [
    [11, 10.72],
    [13.49, 8.84],
    [13.49, 8.12],
    [11, 6.24]
  ],
  lobeTop: [
    [11, 6.24],
    [9.88, 5.4],
    [8.69, 4],
    [6.56, 4]
  ],
  side: [
    [6.56, 4],
    [4.24, 4],
    [3, 6.61],
    [3, 10.53]
  ],
  belly: [
    [3, 10.53],
    [3, 15.01],
    [6.73, 18],
    [11, 18]
  ]
} satisfies Record<keyof RopeHalf, Cubic>

const ROPE_WIDTH = 2
// The under strand stops this far from the over strand at each crossing.
const CROSSING_GAP = 0.8
// Fraction of each curve beside a crossing that carries the over strand's gap.
const CROSSING_REACH = 0.35
const SEGMENTS_PER_CURVE = 16

function sampleCubic(cubic: Cubic, mirrored: boolean): Polyline {
  const [p0, p1, p2, p3] = mirrored ? [cubic[3], cubic[2], cubic[1], cubic[0]] : cubic
  const line = new Float64Array((SEGMENTS_PER_CURVE + 1) * 2)
  for (let i = 0; i <= SEGMENTS_PER_CURVE; i++) {
    const t = i / SEGMENTS_PER_CURVE
    const u = 1 - t
    const a = u * u * u
    const b = 3 * u * u * t
    const c = 3 * u * t * t
    const d = t * t * t
    const x = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0]
    line[i * 2] = mirrored ? MENU_BAR_ICON_SIZE_1X - x : x
    line[i * 2 + 1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]
  }
  return line
}

function ropeHalf(mirrored: boolean): RopeHalf {
  // Mirrored curves run the other way: belly -> side -> lobe top -> notch -> eye -> right arm end.
  return {
    arm: sampleCubic(LEFT_HALF.arm, mirrored),
    eye: sampleCubic(LEFT_HALF.eye, mirrored),
    lobeTop: sampleCubic(LEFT_HALF.lobeTop, mirrored),
    side: sampleCubic(LEFT_HALF.side, mirrored),
    belly: sampleCubic(LEFT_HALF.belly, mirrored)
  }
}

function crossingWindow(before: Polyline, after: Polyline): Polyline {
  const keep = Math.round(CROSSING_REACH * SEGMENTS_PER_CURVE) * 2
  const window = new Float64Array(keep * 2 + 2)
  window.set(before.subarray(before.length - keep - 2))
  window.set(after.subarray(2, keep + 2), keep + 2)
  return window
}

/** Each rope piece with the over strands it passes under. */
function ropePieces(): { line: Polyline; under: Polyline[] }[] {
  const left = ropeHalf(false)
  const right = ropeHalf(true)
  // The right strand coming down from its lobe crosses over the left strand at the notch.
  const notch = crossingWindow(right.lobeTop, right.eye)
  // The left arm crosses over the right arm at the centre.
  const centre = crossingWindow(left.arm, left.eye)
  return [
    { line: left.arm, under: [] },
    { line: left.eye, under: [notch] },
    { line: left.lobeTop, under: [notch] },
    { line: left.side, under: [] },
    { line: left.belly, under: [] },
    { line: right.belly, under: [] },
    { line: right.side, under: [] },
    { line: right.lobeTop, under: [] },
    { line: right.eye, under: [centre] },
    { line: right.arm, under: [centre] }
  ]
}

/** Distance from (px, py) to the polyline; `butt` squares off its two ends instead of rounding them. */
function distanceToPolyline(line: Polyline, px: number, py: number, butt: boolean): number {
  let nearestSq = Infinity
  const last = line.length / 2 - 2
  for (let s = 0; s <= last; s++) {
    const ax = line[s * 2]
    const ay = line[s * 2 + 1]
    const dx = line[s * 2 + 2] - ax
    const dy = line[s * 2 + 3] - ay
    const lengthSq = dx * dx + dy * dy
    let t = lengthSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lengthSq : 0
    if (butt && ((s === 0 && t < 0) || (s === last && t > 1))) {
      continue
    }
    t = Math.min(1, Math.max(0, t))
    const ex = px - (ax + t * dx)
    const ey = py - (ay + t * dy)
    nearestSq = Math.min(nearestSq, ex * ex + ey * ey)
  }
  return Math.sqrt(nearestSq)
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number }

function boundsOf(line: Polyline, margin: number): Bounds {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (let i = 0; i < line.length; i += 2) {
    bounds.minX = Math.min(bounds.minX, line[i] - margin)
    bounds.maxX = Math.max(bounds.maxX, line[i] + margin)
    bounds.minY = Math.min(bounds.minY, line[i + 1] - margin)
    bounds.maxY = Math.max(bounds.maxY, line[i + 1] + margin)
  }
  return bounds
}

/** Coverage of the knot as 0-255 alpha, one byte per pixel, from its signed distance at each pixel centre. */
function renderGlyphAlpha(scale: 1 | 2): Uint8Array {
  const size = MENU_BAR_ICON_SIZE_1X * scale
  const half = ROPE_WIDTH / 2
  // Pixels farther than this from a piece's centreline get no coverage from it.
  const reach = half + 1 / scale
  const pieces = ropePieces().map((piece) => ({ ...piece, bounds: boundsOf(piece.line, reach) }))
  const alpha = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) / scale
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale
      let distance = Infinity
      for (let p = 0; p < pieces.length; p++) {
        const { line, under, bounds } = pieces[p]
        if (px < bounds.minX || px > bounds.maxX || py < bounds.minY || py > bounds.maxY) {
          continue
        }
        let pieceDistance = distanceToPolyline(line, px, py, false) - half
        // A strand passing under another stops short of it on both sides.
        for (let o = 0; o < under.length; o++) {
          const gapDistance = half + CROSSING_GAP - distanceToPolyline(under[o], px, py, true)
          pieceDistance = Math.max(pieceDistance, gapDistance)
        }
        distance = Math.min(distance, pieceDistance)
      }
      // A one-pixel ramp across the edge, in device pixels.
      const coverage = Math.min(1, Math.max(0, 0.5 - distance * scale))
      alpha[y * size + x] = Math.round(coverage * 255)
    }
  }
  return alpha
}

function toTemplateBitmap(alpha: Uint8Array): Buffer {
  // RGB stays 0 (pure black) so AppKit tints the template from alpha alone.
  const bitmap = Buffer.alloc(alpha.length * 4)
  for (let i = 0; i < alpha.length; i++) {
    bitmap[i * 4 + 3] = alpha[i]
  }
  return bitmap
}

let cachedBitmaps: { bitmap1x: Buffer; bitmap2x: Buffer } | null = null

/** BGRA template bitmaps for the 22x22 @1x and 44x44 @2x representations, rendered once per process. */
export function buildMenuBarTemplateBitmaps(): { bitmap1x: Buffer; bitmap2x: Buffer } {
  cachedBitmaps ??= {
    bitmap1x: toTemplateBitmap(renderGlyphAlpha(1)),
    bitmap2x: toTemplateBitmap(renderGlyphAlpha(2))
  }
  return {
    bitmap1x: Buffer.from(cachedBitmaps.bitmap1x),
    bitmap2x: Buffer.from(cachedBitmaps.bitmap2x)
  }
}
