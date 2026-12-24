import { expect, it } from 'vitest'
import { HatchingEggMotion } from './hatching-egg-motion'

const run = (egg: HatchingEggMotion, milliseconds: number): void => {
  for (let at = 0; at < milliseconds; at += 16) {
    egg.advance(16)
  }
}

it('wobbles shut, cracks open on two eyes, and closes to rest', () => {
  const egg = new HatchingEggMotion()
  expect(egg.resting).toBe(true)
  expect(egg.frame().eyes).toBe('')
  egg.hatch(true)
  run(egg, 200)
  expect(egg.frame().eyes).toBe('')
  expect(egg.frame().shell).not.toContain('rotate(0.00')
  run(egg, 1000)
  expect(egg.frame().eyes.split('Z').length - 1).toBe(2)
  expect(egg.resting).toBe(false)
  egg.hatch(false)
  run(egg, 1500)
  expect(egg.resting).toBe(true)
  expect(egg.frame().eyes).toBe('')
})

it('goes straight to either end for reduced motion', () => {
  const egg = new HatchingEggMotion()
  egg.settle(true)
  expect(egg.frame().eyes).not.toBe('')
  expect(egg.frame().shell).toContain('rotate(0.00')
  egg.settle(false)
  expect(egg.resting).toBe(true)
})
