import { expect, it } from 'vitest'
import {
  effortPointerTarget,
  effortSliderSettled,
  effortSliderShape,
  nearestEffortStop,
  restingEffortSlider,
  rubberBand,
  stepEffortSlider,
  trackEffortPointer,
  type EffortSliderSpring
} from './effort-slider-spring'

function run(state: EffortSliderSpring, fps: number, seconds: number): number[] {
  const positions: number[] = []
  for (let frame = 0; frame < fps * seconds; frame += 1) {
    stepEffortSlider(state, 1 / fps)
    positions.push(state.position)
  }
  return positions
}

it('runs past its stop once, by a little, then settles there', () => {
  const state = { ...restingEffortSlider(0), target: 0.5 }
  const positions = run(state, 60, 1)
  const peak = Math.max(...positions)
  // An underdamped spring at this ratio overshoots by about 15% of the distance.
  expect(peak).toBeGreaterThan(0.5 * 1.08)
  expect(peak).toBeLessThan(0.5 * 1.25)
  expect(effortSliderSettled(state)).toBe(true)
  expect(state.position).toBeCloseTo(0.5, 2)
})

it('moves the same way at 60 and 120 frames a second', () => {
  const slow = { ...restingEffortSlider(0), target: 1 }
  const fast = { ...restingEffortSlider(0), target: 1 }
  const at60 = run(slow, 60, 0.3)
  const at120 = run(fast, 120, 0.3)
  at60.forEach((position, frame) => expect(at120[frame * 2 + 1]).toBeCloseTo(position, 3))
})

it('gives less and less past an end, and never leaves the control', () => {
  expect(rubberBand(0.4)).toBe(0.4)
  const near = rubberBand(1.02) - 1
  const far = rubberBand(1.12) - 1
  expect(near).toBeGreaterThan(0)
  expect(far).toBeGreaterThan(near)
  expect(far).toBeLessThan(0.03)
  expect(rubberBand(-0.12)).toBeCloseTo(-far, 6)
  expect(effortPointerTarget(9)).toBe(effortPointerTarget(4))
})

it('is under a moving pointer at once, and lets go with a capped share of its speed', () => {
  const state = { ...restingEffortSlider(0), held: true }
  trackEffortPointer(state, 0.3, 0.016)
  expect(state.position).toBe(0.3)
  expect(state.velocity).toBe(0)
  trackEffortPointer(state, 0.9, 0.016)
  expect(state.position).toBe(0.9)
  expect(state.velocity).toBe(3)
  expect(effortSliderShape(state).thumbX).toBeGreaterThan(1.1)

  // A pointer that stops keeps the thumb and loses the speed.
  run(state, 60, 0.4)
  expect(state.position).toBe(0.9)
  expect(state.velocity).toBeLessThan(0.01)
  expect(effortSliderSettled(state)).toBe(false)

  Object.assign(state, { held: false, tracking: false, target: 1 })
  expect(Math.max(...run(state, 60, 1))).toBeGreaterThan(1.01)
  expect(effortSliderSettled(state)).toBe(true)
})

it('stretches the thumb along its travel and thickens the track while held', () => {
  const rest = effortSliderShape(restingEffortSlider(0.5))
  expect([rest.thumbX, rest.thumbY, rest.trackY, rest.readout]).toEqual([1, 1, 1, 1])
  const moving = effortSliderShape({ ...restingEffortSlider(0.5), velocity: 4 })
  expect(moving.thumbX).toBeGreaterThan(1)
  expect(moving.thumbY).toBeLessThan(1)
  const held = effortSliderShape({ ...restingEffortSlider(0.5), press: 1 })
  expect(held.trackY).toBeGreaterThan(1)
})

it('names the closest stop, ends included', () => {
  expect([-1, 0, 0.12, 0.13, 0.5, 0.99, 3].map((ratio) => nearestEffortStop(ratio, 5))).toEqual([
    0, 0, 0, 1, 2, 4, 4
  ])
})
