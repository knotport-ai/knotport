import { expect, it } from 'vitest'
import { estimateCostUsd, normalizeModelForPricing } from './claude-model-pricing'

const MILLION_EACH = {
  inputTokens: 1_000_000,
  outputTokens: 1_000_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 2_000_000,
  cacheWrite1hTokens: 1_000_000
}

it('prices Opus 5.6 and Sonnet 5.6 at their published rates', () => {
  // Input, output, cache read, 5-minute write and 1-hour write.
  expect(estimateCostUsd('claude-opus-5-6', MILLION_EACH)).toBeCloseTo(4 + 20 + 0.2 + 5 + 8)
  expect(estimateCostUsd('claude-sonnet-5-6', MILLION_EACH)).toBeCloseTo(2 + 10 + 0.1 + 2.5 + 4)
})

it('resolves suffixed and provider ids to the 5.6 models', () => {
  expect(normalizeModelForPricing('claude-opus-5-6[1m]')).toBe('claude-opus-5-6')
  expect(normalizeModelForPricing('global.anthropic.claude-sonnet-5-6')).toBe('claude-sonnet-5-6')
})
