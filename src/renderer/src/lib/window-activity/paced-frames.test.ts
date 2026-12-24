import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextPacedFrame, pacedFrames } from './paced-frames'

const REFRESH_MS = 1000 / 120
let frames: ((at: number) => void)[] = []
let asked = 0

beforeEach(() => {
  frames = []
  asked = 0
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (step: (at: number) => void) => {
    asked += 1
    return frames.push(step)
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function run(ms: number): void {
  for (let passed = 0; passed < ms; passed += REFRESH_MS) {
    vi.advanceTimersByTime(REFRESH_MS)
    frames.splice(0).forEach((step) => step(performance.now()))
  }
}

function loop(perSecond: number): { steps: number[]; stop: () => void } {
  const steps: number[] = []
  let id = 0
  const step = (at: number): void => {
    steps.push(at)
    id = pacedFrames.request(step, nextPacedFrame(at, perSecond))
  }
  id = pacedFrames.request(step)
  return { steps, stop: () => pacedFrames.cancel(id) }
}

it('draws at its own rate on a faster display, asking for no frames in between', () => {
  const thirty = loop(30)
  run(1000)
  thirty.stop()
  expect(thirty.steps.length).toBeGreaterThanOrEqual(28)
  expect(thirty.steps.length).toBeLessThanOrEqual(32)
  expect(asked).toBeLessThanOrEqual(33)
})

it('lands slower loops on the frames of faster ones, whenever each began', () => {
  const sixty = loop(60)
  run(90)
  const thirty = loop(30)
  run(120)
  const other = loop(30)
  run(1000)
  for (const each of [sixty, thirty, other]) {
    each.stop()
  }
  expect(other.steps.slice(2).every((at) => thirty.steps.includes(at))).toBe(true)
  expect(thirty.steps.slice(2).every((at) => sixty.steps.includes(at))).toBe(true)
})

it('asks for no frame once nothing waits', () => {
  const sixty = loop(60)
  run(50)
  sixty.stop()
  asked = 0
  run(200)
  expect(asked).toBe(0)
})
