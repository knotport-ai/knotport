import { nativeImage, type NativeImage } from 'electron'

const MENU_BAR_ICON_SIZE_1X = 22
const MENU_BAR_ICON_SIZE_2X = 44

function fract(v: number): number {
  return v - Math.floor(v)
}

function ign(x: number, y: number, seed: number): number {
  const sx = x + seed * 17.13
  const sy = y + seed * 31.71
  return fract(52.9829189 * fract(0.06711056 * sx + 0.00583715 * sy))
}

function hash2(x: number, y: number): number {
  return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

// Variant 1 Razor-Crest Stipple Sand Dune on the 44x44 @2x Retina grid (medium grain, no dev badge).
function sampleSandDuneAlpha(gx: number, gy: number): number {
  const n1 = ign(gx, gy, 1)
  const n2 = hash2(gx, gy)

  const baseY = 34.5
  const peakX = 24.2
  const peakY = 11.2

  if (gx > peakX + 0.6 && gx < peakX + 12.5) {
    const dx = gx - peakX
    const plumeCenterY = peakY + 0.24 * dx + 0.025 * dx * dx
    const distY = Math.abs(gy - plumeCenterY)
    const spread = 0.85 + 0.26 * dx
    if (distY < spread) {
      const density = 0.34 * (1 - dx / 13) * (1 - distY / spread)
      if (n1 < density) {
        return 0.65 + 0.3 * n2
      }
    }
  }

  if (gy > 33.2 && gy <= 36.4 && gx >= 2 && gx <= 41) {
    const edgeFade = Math.sin(clamp((gx - 2) / 39, 0, 1) * Math.PI)
    const floorDist = Math.abs(gy - 34.6)
    const skirtProb = 0.38 * edgeFade * clamp(1 - floorDist / 1.9, 0, 1)
    if (gy > baseY && n1 < skirtProb) {
      return 0.55 + 0.35 * n2
    }
  }

  if (gx < 3 || gx > 40.2 || gy > baseY + 0.4) {
    return 0
  }

  let topY: number
  if (gx <= peakX) {
    const u = clamp((gx - 3) / (peakX - 3), 0, 1)
    topY = baseY - (baseY - peakY) * u ** 1.38
  } else {
    const u = clamp((gx - peakX) / (39.6 - peakX), 0, 1)
    topY = peakY + (baseY - peakY) * u ** 0.98
  }

  const edgeJitter = (n2 - 0.5) * 0.75
  if (gy < topY + edgeJitter) {
    return 0
  }

  const t = clamp((gy - peakY) / (baseY - peakY), 0, 1)
  const ridgeX = peakX - 3.1 * Math.sin(t * Math.PI * 1.06) + 3.2 * t ** 1.35
  const baseFeather = clamp((baseY + 0.4 - gy) / 2.2, 0, 1)

  if (gx <= ridgeX) {
    const dRidge = ridgeX - gx
    const spanLeft = Math.max(1, ridgeX - 3)
    const rampRatio = clamp(1 - dRidge / spanLeft, 0, 1)
    if (dRidge < 3.4 && gy < baseY - 1) {
      return 0.93 + 0.07 * n2
    }
    const grainThreshold = clamp(0.46 + 0.56 * rampRatio ** 0.72, 0, 0.98)
    const modulated = n1 < grainThreshold ? 0.78 + 0.22 * rampRatio : 0.24 * rampRatio
    return modulated * (0.45 + 0.55 * baseFeather)
  }

  const dRight = gx - ridgeX
  const spanRight = Math.max(1, 39.6 - ridgeX)
  const slipRatio = clamp(dRight / spanRight, 0, 1)
  const prob = clamp(0.54 * (1 - 0.58 * slipRatio) + 0.18 * t, 0.08, 0.78)
  if (n1 < prob) {
    return (0.58 + 0.34 * n2) * (0.4 + 0.6 * baseFeather)
  }
  return 0
}

function buildSandDuneAlphaField2x(): Float64Array {
  const field = new Float64Array(MENU_BAR_ICON_SIZE_2X * MENU_BAR_ICON_SIZE_2X)
  for (let y = 0; y < MENU_BAR_ICON_SIZE_2X; y++) {
    for (let x = 0; x < MENU_BAR_ICON_SIZE_2X; x++) {
      field[y * MENU_BAR_ICON_SIZE_2X + x] = clamp(sampleSandDuneAlpha(x + 0.5, y + 0.5), 0, 1)
    }
  }
  return field
}

function buildTemplateBitmaps(): { bitmap1x: Buffer; bitmap2x: Buffer } {
  const alpha2x = buildSandDuneAlphaField2x()
  const bitmap2x = Buffer.alloc(MENU_BAR_ICON_SIZE_2X * MENU_BAR_ICON_SIZE_2X * 4)
  for (let i = 0; i < alpha2x.length; i++) {
    bitmap2x[i * 4 + 3] = Math.round(alpha2x[i] * 255)
  }

  // 2x2 supersampled average of the 44x44 Retina alpha field; RGB channels stay 0 for NSImage template tinting.
  const bitmap1x = Buffer.alloc(MENU_BAR_ICON_SIZE_1X * MENU_BAR_ICON_SIZE_1X * 4)
  for (let y = 0; y < MENU_BAR_ICON_SIZE_1X; y++) {
    const y0 = y * 2 * MENU_BAR_ICON_SIZE_2X
    const y1 = (y * 2 + 1) * MENU_BAR_ICON_SIZE_2X
    for (let x = 0; x < MENU_BAR_ICON_SIZE_1X; x++) {
      const x0 = x * 2
      const avgAlpha =
        (alpha2x[y0 + x0] + alpha2x[y0 + x0 + 1] + alpha2x[y1 + x0] + alpha2x[y1 + x0 + 1]) * 0.25
      bitmap1x[(y * MENU_BAR_ICON_SIZE_1X + x) * 4 + 3] = Math.round(avgAlpha * 255)
    }
  }

  return { bitmap1x, bitmap2x }
}

export function createMacMenuBarImage(): NativeImage | null {
  const { bitmap1x, bitmap2x } = buildTemplateBitmaps()
  const image = nativeImage.createFromBitmap(bitmap1x, {
    width: MENU_BAR_ICON_SIZE_1X,
    height: MENU_BAR_ICON_SIZE_1X
  })
  const { width, height } = image.getSize()
  if (width <= 0 || height <= 0) {
    console.warn('[system-tray] macOS menu bar icon could not be created')
    return null
  }

  const retinaImage = nativeImage.createFromBitmap(bitmap2x, {
    width: MENU_BAR_ICON_SIZE_2X,
    height: MENU_BAR_ICON_SIZE_2X
  })
  const retinaSize = retinaImage.getSize()
  if (retinaSize.width > 0 && retinaSize.height > 0) {
    try {
      image.addRepresentation({
        scaleFactor: 2,
        dataURL: retinaImage.toDataURL()
      })
    } catch (error) {
      // Bad 2x data may blur Retina but must not abort tray creation.
      console.warn('[system-tray] macOS retina menu bar icon could not be added', error)
    }
  } else {
    console.warn('[system-tray] macOS retina menu bar icon could not be created')
  }
  image.setTemplateImage(true)
  return image
}
