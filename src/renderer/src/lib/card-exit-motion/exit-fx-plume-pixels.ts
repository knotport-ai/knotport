// Plume's pixels: the card burns away from its bottom edge, with a bright melt line at the front and
// a short hot band above it. Writes the card layer and the glow layer for one frame.

/** `src` the card's pixels, `T` each pixel's ignition distance, `F` the front's distance now. */
export function shadePlumePixels(
  src: Uint8ClampedArray,
  T: Float32Array,
  F: number,
  o: Uint8ClampedArray,
  g: Uint8ClampedArray
): void {
  for (let i = 0, j = 0; i < T.length; i++, j += 4) {
    const a = src[j + 3]
    if (a === 0) {
      o[j + 3] = 0
      g[j + 3] = 0
      continue
    }
    const d = T[i] - F
    let r = src[j]
    let gg = src[j + 1]
    let b = src[j + 2]
    let al = a
    let glow = 0
    if (d < -1.2) {
      al = 0
    } else if (d < 0) {
      const k = (d + 1.2) / 1.2
      r = 255
      gg = 190
      b = 110
      al = a * k
      glow = 0.9 * k
    } else if (d < 5) {
      const k = d / 5
      r = 255
      gg = 246 - 90 * k
      b = 212 - 150 * k
      glow = 1 - 0.5 * k
    } else if (d < 19) {
      const k = (d - 5) / 14
      const heat = (1 - k) * (1 - k)
      r += (255 - r) * heat * 0.8
      gg += (128 - gg) * heat * 0.75
      b += (48 - b) * heat * 0.75
      glow = heat * 0.28
    }
    o[j] = r
    o[j + 1] = gg
    o[j + 2] = b
    o[j + 3] = al
    if (glow > 0) {
      g[j] = 255
      g[j + 1] = 120 + 100 * glow
      g[j + 2] = 40 + 40 * glow
      g[j + 3] = 255 * Math.min(1, glow)
    } else {
      g[j + 3] = 0
    }
  }
}
