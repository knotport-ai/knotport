import { expect, it } from 'vitest'
import { frameSize } from '../../native/listening/listening-protocol'
import { energy, Suppressor } from '../../native/listening/suppression'

it('cancels delayed app leakage, labels overlap and releases the hold after quiet', () => {
  const filter = new Suppressor()
  const zero = new Float32Array(frameSize)
  const local = Float32Array.from(zero, (_, i) => 0.17 * Math.sin((2 * Math.PI * i * 280) / 16000))
  filter.push(zero)
  expect(filter.clean(local)).toEqual({ samples: local, uncertain: false })
  const reference = Float32Array.from(zero, (_, i) => 0.3 * Math.sin(i * i * 0.002))
  filter.push(reference)
  filter.push(zero)
  const echo = reference.map((x) => 0.32 * x)
  const cancelled = filter.clean(echo)
  expect(cancelled.uncertain).toBe(true)
  expect(energy(cancelled.samples)).toBeLessThan(energy(echo) * 0.01)
  const overlap = filter.clean(echo.map((x, i) => x + local[i]))
  expect(overlap.uncertain).toBe(true)
  expect(energy(overlap.samples)).toBeGreaterThan(0.6 * energy(local))
  for (let i = 0; i < 12; i++) {
    filter.push(zero)
  }
  expect(filter.clean(local).uncertain).toBe(false)
})
