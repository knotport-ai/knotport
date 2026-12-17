import { expect, it } from 'vitest'
import { frameSize } from '../../native/listening/listening-protocol'
import { energy, SegmentEvidence, Suppressor } from '../../native/listening/suppression'

it('cancels delayed app leakage, labels overlap and releases the hold after quiet', () => {
  const filter = new Suppressor()
  const zero = new Float32Array(frameSize)
  const local = Float32Array.from(zero, (_, i) => 0.17 * Math.sin((2 * Math.PI * i * 280) / 16000))
  filter.push(zero)
  expect(filter.clean(local)).toMatchObject({ samples: local, uncertain: false })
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

it('requires strong aligned echo throughout speech and low residual energy', () => {
  const filter = new Suppressor()
  const app = Float32Array.from({ length: frameSize }, (_, i) => 0.001 * Math.sin(i * i * 0.003))
  const voice = app.map((_, i) => 0.12 * Math.sin(i * 0.11))
  filter.push(app)
  const echo = new SegmentEvidence()
  const independent = new SegmentEvidence()
  for (let i = 0; i < 20; i++) {
    echo.add(filter.clean(app.map((x) => x * 0.6)))
    independent.add(filter.clean(voice))
  }
  expect(echo.summary().echo).toBe(true)
  expect(independent.summary()).toMatchObject({ echo: false, overlapFraction: 1 })
  expect(independent.summary().residualFraction).toBeGreaterThan(0.9)
})
