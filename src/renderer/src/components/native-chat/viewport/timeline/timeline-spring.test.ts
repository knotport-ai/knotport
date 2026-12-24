import { expect, it } from 'vitest'
import { critical, TimelineSpring } from './timeline-spring'

it('reaches its target without passing it, then rests exactly there', () => {
  const spring = new TimelineSpring(0)
  spring.go(10, 0, critical(170))
  let previous = 0
  let now = 0
  while (spring.busy(now)) {
    const value = spring.at(now)
    expect(value).toBeGreaterThanOrEqual(previous - 1e-9)
    expect(value).toBeLessThanOrEqual(10)
    previous = value
    now += 16
  }
  expect(now).toBeLessThan(1500)
  expect(spring.at(now)).toBe(10)
})

it('keeps its speed when it is sent elsewhere', () => {
  const spring = new TimelineSpring(0)
  spring.go(100, 0, critical(200))
  const before = spring.at(100) - spring.at(99)
  spring.go(-50, 100, critical(200))
  expect(spring.at(101) - spring.at(100)).toBeCloseTo(before, 0)
})

it('fades in a straight line', () => {
  const spring = new TimelineSpring(0)
  spring.go(1, 0, { fadeMs: 120 })
  expect([30, 60, 120, 500].map((now) => spring.at(now))).toEqual([0.25, 0.5, 1, 1])
  expect(spring.busy(121)).toBe(false)
})

it('moves with its list when rows arrive above', () => {
  const spring = new TimelineSpring(0)
  spring.go(4, 0, critical(200))
  const value = spring.at(50)
  spring.shift(20)
  expect(spring.at(50)).toBeCloseTo(value + 20, 9)
  expect(spring.target).toBe(24)
})
