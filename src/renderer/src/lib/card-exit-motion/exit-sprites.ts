// Soft radial sprites for flame, ember and smoke, drawn once on first use and kept for the session.
import { context2d, makeCanvas } from './exit-math'

type Stop = [number, string]

export type FireSprites = {
  hot: HTMLCanvasElement
  mid: HTMLCanvasElement
  cool: HTMLCanvasElement
  /** Light theme: tongues summed off-screen before they are laid on the page. */
  hotA: HTMLCanvasElement
  midA: HTMLCanvasElement
  coolA: HTMLCanvasElement
  ember: HTMLCanvasElement
  emberLight: HTMLCanvasElement
  smoke: HTMLCanvasElement
  smokeDark: HTMLCanvasElement
}

function radialSprite(size: number, stops: readonly Stop[]): HTMLCanvasElement {
  const canvas = makeCanvas(size, size)
  const ctx = context2d(canvas)
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color)
  }
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return canvas
}

let sprites: FireSprites | null = null

export function fireSprites(): FireSprites {
  sprites ??= {
    hot: radialSprite(128, [
      [0, 'rgba(255,252,236,1)'],
      [0.22, 'rgba(255,230,150,0.95)'],
      [0.5, 'rgba(255,160,50,0.55)'],
      [0.78, 'rgba(255,90,20,0.16)'],
      [1, 'rgba(255,60,10,0)']
    ]),
    mid: radialSprite(128, [
      [0, 'rgba(255,215,120,0.95)'],
      [0.3, 'rgba(255,150,40,0.75)'],
      [0.62, 'rgba(240,80,20,0.3)'],
      [1, 'rgba(200,40,10,0)']
    ]),
    cool: radialSprite(128, [
      [0, 'rgba(255,120,40,0.75)'],
      [0.4, 'rgba(210,60,20,0.4)'],
      [1, 'rgba(120,20,10,0)']
    ]),
    hotA: radialSprite(128, [
      [0, 'rgba(255,214,110,0.75)'],
      [0.3, 'rgba(255,160,40,0.55)'],
      [0.62, 'rgba(245,96,22,0.22)'],
      [1, 'rgba(230,60,10,0)']
    ]),
    midA: radialSprite(128, [
      [0, 'rgba(255,150,40,0.7)'],
      [0.35, 'rgba(246,100,24,0.48)'],
      [0.7, 'rgba(222,62,18,0.16)'],
      [1, 'rgba(200,40,10,0)']
    ]),
    coolA: radialSprite(128, [
      [0, 'rgba(236,84,30,0.55)'],
      [0.45, 'rgba(205,56,22,0.26)'],
      [1, 'rgba(160,32,12,0)']
    ]),
    ember: radialSprite(64, [
      [0, 'rgba(255,255,240,1)'],
      [0.14, 'rgba(255,220,140,0.95)'],
      [0.4, 'rgba(255,130,40,0.35)'],
      [1, 'rgba(255,80,20,0)']
    ]),
    emberLight: radialSprite(64, [
      [0, 'rgba(255,240,190,1)'],
      [0.16, 'rgba(255,160,40,0.95)'],
      [0.45, 'rgba(236,90,20,0.35)'],
      [1, 'rgba(220,60,10,0)']
    ]),
    smoke: radialSprite(96, [
      [0, 'rgba(60,56,52,0.5)'],
      [0.5, 'rgba(60,56,52,0.2)'],
      [1, 'rgba(60,56,52,0)']
    ]),
    smokeDark: radialSprite(96, [
      [0, 'rgba(170,165,160,0.32)'],
      [0.5, 'rgba(150,145,140,0.12)'],
      [1, 'rgba(150,145,140,0)']
    ])
  }
  return sprites
}

let flameBuffer: HTMLCanvasElement | null = null

/** One reusable off-screen buffer, grown to the largest flame body asked for. */
export function flameBufferAtLeast(w: number, h: number): HTMLCanvasElement {
  if (!flameBuffer || flameBuffer.width < w || flameBuffer.height < h) {
    flameBuffer = makeCanvas(
      Math.max(w, flameBuffer?.width ?? 0),
      Math.max(h, flameBuffer?.height ?? 0)
    )
  }
  return flameBuffer
}

/** Frees the shared buffer once nothing is burning, so an idle window holds no flame memory. */
export function releaseFlameBuffer(): void {
  if (flameBuffer) {
    flameBuffer.width = 0
    flameBuffer.height = 0
    flameBuffer = null
  }
}
