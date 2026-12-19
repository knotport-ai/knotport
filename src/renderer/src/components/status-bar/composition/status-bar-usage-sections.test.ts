import { expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getStatusBarUsageSections } from './status-bar-usage-sections'

const bucket = (name: string, usedPercent: number) => ({
  name,
  usedPercent,
  windowMinutes: 0,
  resetsAt: null,
  resetDescription: null
})

it('shows a Copilot Free chat headline in Detailed mode when there is no AIC bucket (#56769)', () => {
  const free: ProviderRateLimits = {
    provider: 'copilot',
    status: 'ok',
    session: null,
    weekly: null,
    monthly: null,
    buckets: [bucket('Chat', 10), bucket('Completions', 2)],
    updatedAt: 1,
    error: null
  }
  expect(
    getStatusBarUsageSections(free, 'verbose').map((s) => [s.label, s.window.usedPercent])
  ).toEqual([['Chat', 10]])
})

it('uses unlabeled overall totals in compact bottom status bar even when local 5h or scoped windows hit 100%', () => {
  const antigravity: ProviderRateLimits = {
    provider: 'antigravity',
    status: 'ok',
    session: { usedPercent: 100, windowMinutes: 300, resetsAt: 1000, resetDescription: null },
    weekly: { usedPercent: 36, windowMinutes: 10_080, resetsAt: 5000, resetDescription: null },
    buckets: [
      {
        name: 'Gemini models',
        group: 'Gemini models',
        usedPercent: 24,
        windowMinutes: 10_080,
        resetsAt: 6000,
        resetDescription: null
      },
      {
        name: 'Claude/GPT models · Weekly',
        group: 'Claude/GPT models',
        usedPercent: 36,
        windowMinutes: 10_080,
        resetsAt: 5000,
        resetDescription: null
      },
      {
        name: 'Claude/GPT models · 5h',
        group: 'Claude/GPT models',
        usedPercent: 100,
        windowMinutes: 300,
        resetsAt: 1000,
        resetDescription: null
      }
    ],
    updatedAt: 1,
    error: null
  }
  const claude: ProviderRateLimits = {
    provider: 'claude',
    status: 'ok',
    session: { usedPercent: 100, windowMinutes: 300, resetsAt: 1000, resetDescription: null },
    weekly: { usedPercent: 86, windowMinutes: 10_080, resetsAt: 5000, resetDescription: null },
    fableWeekly: {
      usedPercent: 100,
      windowMinutes: 10_080,
      resetsAt: 5000,
      resetDescription: null
    },
    updatedAt: 1,
    error: null
  }
  const codex: ProviderRateLimits = {
    provider: 'codex',
    status: 'ok',
    session: { usedPercent: 100, windowMinutes: 300, resetsAt: 1000, resetDescription: null },
    weekly: { usedPercent: 42, windowMinutes: 10_080, resetsAt: 5000, resetDescription: null },
    updatedAt: 1,
    error: null
  }

  expect(
    getStatusBarUsageSections(antigravity, 'compact').map((s) => [s.label, s.window.usedPercent])
  ).toEqual([['', 30]])
  expect(
    getStatusBarUsageSections(claude, 'compact').map((s) => [s.label, s.window.usedPercent])
  ).toEqual([['', 86]])
  expect(
    getStatusBarUsageSections(codex, 'compact').map((s) => [s.label, s.window.usedPercent])
  ).toEqual([['', 42]])
})
