// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { playCardExit } from './card-exit-motion'
import { SlideFx } from './exit-fx-base'
import { EVERYDAY_TEMPO } from './exit-tempo'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function card(): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-exit-motion-item', 'card')
  el.textContent = 'Draft the release notes'
  document.body.append(el)
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 280, 64))
  return el
}

it('skips the motion, never the close, when the card cannot be pictured', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const el = card()
  expect(() =>
    playCardExit({ element: el, action: 'cancel', effect: 'burn', point: null, key: 'k' })
  ).not.toThrow()
  expect(el.style.visibility).toBe('')
  expect(el.style.pointerEvents).toBe('')
  expect(warn).toHaveBeenCalledTimes(1)
  // Nothing is left marked as leaving: a second close tries again.
  playCardExit({ element: el, action: 'cancel', effect: 'burn', point: null, key: 'k' })
  expect(warn).toHaveBeenCalledTimes(2)
  // No overlay was left behind.
  expect(document.querySelector('canvas')).toBeNull()
})

it('ignores a card that is gone or has no size', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const detached = document.createElement('div')
  playCardExit({ element: detached, action: 'done', effect: 'peel', point: null, key: 'a' })
  const flat = card()
  vi.spyOn(flat, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0))
  playCardExit({ element: flat, action: 'done', effect: 'peel', point: null, key: 'b' })
  expect(flat.style.visibility).toBe('')
  expect(warn).not.toHaveBeenCalled()
})

it('slides a wide row 18 px aside as it fades out in 220 ms, eased out', () => {
  const canvas = document.createElement('canvas')
  const fx = new SlideFx(
    {
      snapshot: {
        canvas,
        pixels: new Uint8ClampedArray(0),
        w: 1200,
        h: 34,
        scale: 2,
        radius: 0,
        shadows: []
      },
      rect: { x: 40, y: 300, w: 1200, h: 34 },
      origin: { x: 0, y: 0 },
      action: 'cancel',
      dark: false,
      seed: 1,
      neighbors: [],
      bounds: { left: 0, top: 0, right: 1440, bottom: 900 }
    },
    EVERYDAY_TEMPO.slide
  )
  const drawn: { x: number; alpha: number }[] = []
  const ctx = {
    globalAlpha: 1,
    save: () => {},
    restore: () => {},
    drawImage(_image: unknown, x: number) {
      drawn.push({ x, alpha: this.globalAlpha })
    }
  }
  for (const ms of [0, 55, 110, 220]) {
    fx.step((ms - fx.t) / 1000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slide only calls save, restore, drawImage and globalAlpha, all faked here.
    fx.drawMain(ctx as unknown as CanvasRenderingContext2D)
  }
  expect(fx.total).toBe(220)
  const expected = [
    { shift: 0, alpha: 1 },
    { shift: 10.41, alpha: 0.42 },
    { shift: 15.75, alpha: 0.125 },
    { shift: 18, alpha: 0 }
  ]
  drawn.forEach(({ x, alpha }, i) => {
    expect(x - 40).toBeCloseTo(expected[i]!.shift, 1)
    expect(alpha).toBeCloseTo(expected[i]!.alpha, 2)
  })
  expect(fx.finished()).toBe(true)
})
