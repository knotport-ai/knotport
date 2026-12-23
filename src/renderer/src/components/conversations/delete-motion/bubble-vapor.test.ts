import { describe, expect, it } from 'vitest'
import { buildMotes, wipeMask, type BubbleSample } from './bubble-vapor'
import {
  VAPOR_LIFETIME_MS,
  VAPOR_MAX_MOTES,
  VAPOR_MAX_PICTURE_MOTES
} from './transcript-exit-timing'

function sample(columns: number, rows: number, hasPicture = false): BubbleSample {
  const pixels = new Uint8ClampedArray(columns * rows * 4)
  for (let index = 0; index < pixels.length; index += 4) {
    pixels.set([index % 256, 40, 200, 255], index)
  }
  return { columns, rows, pixels, hasPicture }
}

const random = (): (() => number) => {
  let seed = 7
  return () => {
    seed = (seed * 16_807) % 2_147_483_647
    return seed / 2_147_483_647
  }
}

describe('bubble vapor', () => {
  it('costs no more for a tall bubble than for a sentence', () => {
    const tall = buildMotes(sample(200, 600), { mine: true, surface: null }, random())
    expect(tall.length).toBeGreaterThan(VAPOR_MAX_MOTES * 0.9)
    expect(tall.length).toBeLessThanOrEqual(VAPOR_MAX_MOTES)
    const picture = buildMotes(sample(200, 600, true), { mine: true, surface: null }, random())
    expect(picture.length).toBeLessThanOrEqual(VAPOR_MAX_PICTURE_MOTES)
    const shared = buildMotes(
      sample(200, 600),
      { mine: true, surface: null, share: 0.25 },
      random()
    )
    expect(shared.length).toBeLessThanOrEqual(VAPOR_MAX_MOTES / 4)
  })

  it('finishes every mote within the life of its canvas', () => {
    const motes = buildMotes(sample(60, 20), { mine: false, surface: null }, random())
    expect(motes).toHaveLength(1200)
    expect(Math.max(...motes.map((mote) => mote.delay + mote.life))).toBeLessThan(VAPOR_LIFETIME_MS)
  })

  it('pulls the colors of a picture toward the bubble surface', () => {
    const surface = [30, 30, 30] as const
    const motes = buildMotes(sample(40, 10, true), { mine: true, surface }, random())
    // Green 40 and blue 200 move 66% of the way to 30.
    expect(motes.every((mote) => mote.color.endsWith(' 33 88)'))).toBe(true)
  })

  it('wipes toward the sender side and then removes the bubble', () => {
    expect(wipeMask(0, true)).toBe('linear-gradient(to right, transparent 0.00%, #000 0.00%)')
    expect(wipeMask(55, true)).toContain('to right')
    expect(wipeMask(55, false)).toContain('to left')
    expect(wipeMask(110, true)).toBeNull()
  })
})
