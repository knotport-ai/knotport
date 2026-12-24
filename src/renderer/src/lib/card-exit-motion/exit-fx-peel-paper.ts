// Peel's paper: the backing a lifting sticker shows (soft sage for Done, neutral grey otherwise) and
// the adhesive it leaves behind on the list.
import { context2d, makeCanvas, rng, roundRectPath } from './exit-math'

type Rgb = readonly [number, number, number]

function rgba(c: Rgb, a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`
}

/** The backing's two-stop fill. */
function backingTint(done: boolean, dark: boolean): [string, string] {
  if (done) {
    return dark ? ['#1d3a2a', '#28503a'] : ['#dcf0e3', '#c6e6d1']
  }
  return dark ? ['#323338', '#3c3d43'] : ['#eceef2', '#dde0e6']
}

/** The sticker's back: a tinted, finely ruled liner cut to the card's own shape (`card` at `scale`). */
export function paintPeelBacking(
  card: HTMLCanvasElement,
  scale: number,
  done: boolean,
  dark: boolean
): HTMLCanvasElement {
  const back = makeCanvas(card.width, card.height)
  const bc = context2d(back)
  const tint = backingTint(done, dark)
  const gr = bc.createLinearGradient(0, 0, back.width, back.height)
  gr.addColorStop(0, tint[0])
  gr.addColorStop(1, tint[1])
  bc.fillStyle = gr
  bc.fillRect(0, 0, back.width, back.height)
  bc.strokeStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.55)'
  bc.lineWidth = scale
  for (let k = -back.height; k < back.width; k += 7 * scale) {
    bc.beginPath()
    bc.moveTo(k, back.height)
    bc.lineTo(k + back.height, 0)
    bc.stroke()
  }
  bc.globalCompositeOperation = 'destination-in'
  bc.drawImage(card, 0, 0)
  return back
}

export type PeelResidueInit = {
  w: number
  h: number
  scale: number
  radius: number
  dark: boolean
  seed: number
  /** The peel's direction, which the drag streaks follow. */
  drag: readonly [number, number]
}

/** Adhesive left where the sticker was: a faint outline, specks and a few drag streaks. */
export function paintPeelResidue({
  w,
  h,
  scale,
  radius,
  dark,
  seed,
  drag
}: PeelResidueInit): HTMLCanvasElement {
  const [dx, dy] = drag
  const canvas = makeCanvas(w * scale, h * scale)
  const rc = context2d(canvas)
  rc.scale(scale, scale)
  const ink: Rgb = dark ? [255, 255, 255] : [40, 44, 52]
  roundRectPath(rc, 0.5, 0.5, w - 1, h - 1, Math.max(2, radius))
  rc.fillStyle = rgba(ink, dark ? 0.035 : 0.045)
  rc.fill()
  rc.strokeStyle = rgba(ink, dark ? 0.07 : 0.09)
  rc.lineWidth = 1
  rc.stroke()
  const rr = rng(seed ^ 0x55)
  for (let k = 0; k < (w * h) / 26; k++) {
    rc.fillStyle = rgba(ink, rr.range(0.03, dark ? 0.09 : 0.11))
    const s = rr.range(0.5, 1.4)
    rc.fillRect(rr.range(3, w - 3), rr.range(3, h - 3), s, s)
  }
  rc.strokeStyle = rgba(ink, dark ? 0.04 : 0.05)
  for (let k = 0; k < 9; k++) {
    const y0 = rr.range(6, h - 6)
    const x0 = rr.range(6, w * 0.5)
    rc.beginPath()
    rc.moveTo(x0, y0)
    rc.lineTo(x0 + dx * rr.range(30, 90), y0 + dy * rr.range(10, 30))
    rc.stroke()
  }
  return canvas
}
