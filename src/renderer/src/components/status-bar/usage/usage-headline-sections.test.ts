import { describe, expect, it } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { COPILOT_AIC_BUCKET_NAME } from '../../../../../shared/agent-usage/rate-limits/copilot-usage-buckets'
import { CURSOR_MODELS_BUCKET_NAME } from '../../../../../shared/agent-usage/rate-limits/cursor-usage-buckets'
import { isGroupedUsagePool } from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import { getUsageHeadlineSection, providerPrimaryMaxUsed } from './usage-headline-sections'

const NOW = Date.UTC(2026, 11, 19, 10, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function win(
  usedPercent: number,
  windowMinutes: number,
  resetsInMs: number | null
): RateLimitWindow {
  return {
    usedPercent,
    windowMinutes,
    resetsAt: resetsInMs === null ? null : NOW + resetsInMs,
    resetDescription: null
  }
}

function bucket(
  name: string,
  usedPercent: number,
  windowMinutes: number,
  resetsInMs: number | null,
  extra?: Partial<RateLimitBucket>
): RateLimitBucket {
  return {
    ...win(usedPercent, windowMinutes, resetsInMs),
    name,
    ...extra
  }
}

function provider(
  id: ProviderRateLimits['provider'],
  overrides: Partial<ProviderRateLimits>
): ProviderRateLimits {
  return {
    provider: id,
    session: null,
    weekly: null,
    updatedAt: NOW,
    error: null,
    status: 'ok',
    ...overrides
  }
}

describe('getUsageHeadlineSection overall total selection', () => {
  it('aggregates Antigravity weekly model-family pools and ignores maxed-out 5h sub-buckets', () => {
    const antigravity = provider('antigravity', {
      // Derived rollups matching parseAntigravityUsageEnvelope output.
      session: win(100, 300, 4 * HOUR + 11 * MIN),
      weekly: win(36, 10_080, 5 * DAY + 3 * HOUR),
      buckets: [
        bucket('Gemini models', 24, 10_080, 5 * DAY + 10 * HOUR, {
          id: 'gemini-weekly',
          group: 'Gemini models'
        }),
        bucket('Claude/GPT models · Weekly', 36, 10_080, 5 * DAY + 3 * HOUR, {
          id: '3p-weekly',
          group: 'Claude/GPT models'
        }),
        bucket('Claude/GPT models · 5h', 100, 300, 4 * HOUR + 11 * MIN, {
          id: '3p-5h',
          group: 'Claude/GPT models'
        })
      ]
    })

    const primary = getUsageHeadlineSection(antigravity, undefined, 'primary')
    const all = getUsageHeadlineSection(antigravity, undefined, 'all')

    expect(primary).not.toBeNull()
    expect(primary?.isAggregate).toBe(true)
    expect(primary?.window.usedPercent).toBe(30)
    expect(primary?.window.windowMinutes).toBe(10_080)
    expect(primary?.window.resetsAt).toBe(NOW + 5 * DAY + 3 * HOUR)
    // Plain overall window (not a single model group), so Compact never renders truncated "Clau...".
    expect(isGroupedUsagePool(primary!.window)).toBe(false)
    expect(all?.window).toEqual(primary?.window)
    expect(providerPrimaryMaxUsed(antigravity)).toBe(30)
  })

  it('keeps Antigravity on its weekly pool when another group only has a maxed-out 5h bucket', () => {
    const antigravity = provider('antigravity', {
      session: win(100, 300, 4 * HOUR + 11 * MIN),
      weekly: win(20, 10_080, 3 * DAY + 19 * HOUR),
      buckets: [
        bucket('Gemini models', 20, 10_080, 3 * DAY + 19 * HOUR, {
          id: 'gemini-weekly',
          group: 'Gemini models'
        }),
        bucket('Claude/GPT models', 100, 300, 4 * HOUR + 11 * MIN, {
          id: '3p-5h',
          group: 'Claude/GPT models'
        })
      ]
    })

    const headline = getUsageHeadlineSection(antigravity, undefined, 'primary')
    expect(headline?.isAggregate).toBe(true)
    expect(headline?.window.usedPercent).toBe(20)
    expect(headline?.window.resetsAt).toBe(NOW + 3 * DAY + 19 * HOUR)
    expect(isGroupedUsagePool(headline!.window)).toBe(false)
  })

  it('reserves 100% on Antigravity aggregate for full exhaustion across every overall pool', () => {
    const partial = provider('antigravity', {
      buckets: [
        bucket('Gemini models', 99, 10_080, 5 * DAY, { group: 'Gemini models' }),
        bucket('Claude/GPT models', 100, 10_080, 4 * DAY, { group: 'Claude/GPT models' })
      ]
    })
    const exhausted = provider('antigravity', {
      buckets: [
        bucket('Gemini models', 100, 10_080, 5 * DAY, { group: 'Gemini models' }),
        bucket('Claude/GPT models', 100, 10_080, 4 * DAY, { group: 'Claude/GPT models' })
      ]
    })

    expect(getUsageHeadlineSection(partial)?.window.usedPercent).toBe(99)
    expect(getUsageHeadlineSection(exhausted)?.window.usedPercent).toBe(100)
    expect(getUsageHeadlineSection(exhausted)?.window.resetsAt).toBe(NOW + 4 * DAY)
  })

  it('selects overall weekly quota over maxed-out 5h session and scoped Fable on Claude', () => {
    const claude = provider('claude', {
      planType: 'max_20x',
      session: win(100, 300, 2 * HOUR),
      weekly: win(86, 10_080, 4 * DAY + 13 * HOUR),
      fableWeekly: win(100, 10_080, 4 * DAY + 13 * HOUR)
    })

    expect(getUsageHeadlineSection(claude, undefined, 'primary')?.window).toBe(claude.weekly)
    expect(getUsageHeadlineSection(claude, undefined, 'all')?.window).toBe(claude.weekly)
    expect(providerPrimaryMaxUsed(claude)).toBe(86)
  })

  it('falls back to Fable only when Claude has no overall primary window and scope is all', () => {
    const fableOnly = provider('claude', {
      fableWeekly: win(96, 10_080, 4 * DAY)
    })

    expect(getUsageHeadlineSection(fableOnly, undefined, 'primary')).toBeNull()
    const statusBar = getUsageHeadlineSection(fableOnly, undefined, 'all')
    expect(statusBar?.window).toBe(fableOnly.fableWeekly)
    expect(statusBar?.label).toBe('Fable')
    expect(providerPrimaryMaxUsed(fableOnly)).toBe(-1)
  })

  it('selects overall weekly/monthly quota over maxed-out 5h sessions across all sibling window providers', () => {
    const codex = provider('codex', {
      planType: 'pro',
      session: win(100, 300, 2 * HOUR),
      weekly: win(42, 10_080, 2 * DAY + 4 * HOUR)
    })
    const openCodeGo = provider('opencode-go', {
      session: win(100, 300, HOUR),
      weekly: win(60, 10_080, 5 * DAY),
      monthly: win(25, 43_200, 18 * DAY)
    })
    const kimi = provider('kimi', {
      session: win(100, 300, HOUR),
      weekly: win(55, 10_080, 4 * DAY),
      monthly: win(18, 43_200, 20 * DAY)
    })
    const minimax = provider('minimax', {
      session: win(100, 300, HOUR),
      weekly: win(28, 10_080, 3 * DAY)
    })
    const muse = provider('muse', {
      session: win(100, 300, HOUR),
      weekly: win(22, 10_080, 6 * DAY)
    })
    const grok = provider('grok', {
      weekly: win(95, 10_080, 2 * DAY),
      monthly: win(35, 43_200, 14 * DAY)
    })
    // ZCode's monthly window is scoped MCP and must never replace weekly total.
    const zcode = provider('zcode', {
      session: win(100, 300, HOUR),
      weekly: win(35, 10_080, 5 * DAY),
      monthly: win(100, 43_200, 20 * DAY)
    })

    expect(getUsageHeadlineSection(codex)?.window).toBe(codex.weekly)
    expect(getUsageHeadlineSection(openCodeGo)?.window).toBe(openCodeGo.monthly)
    expect(getUsageHeadlineSection(kimi)?.window).toBe(kimi.monthly)
    expect(getUsageHeadlineSection(minimax)?.window).toBe(minimax.weekly)
    expect(getUsageHeadlineSection(muse)?.window).toBe(muse.weekly)
    expect(getUsageHeadlineSection(grok)?.window).toBe(grok.monthly)
    expect(getUsageHeadlineSection(zcode)?.window).toBe(zcode.weekly)
    expect(getUsageHeadlineSection(zcode, undefined, 'all')?.window).toBe(zcode.weekly)
  })

  it('prefers Cursor monthly plan total when present, else Cursor Models; keeps Copilot AIC primary', () => {
    const cursorWithPlan = provider('cursor', {
      buckets: [
        bucket(CURSOR_MODELS_BUCKET_NAME, 30, 43_200, 12 * DAY),
        bucket('Other Models', 100, 43_200, 12 * DAY)
      ],
      monthly: win(55, 43_200, 12 * DAY)
    })
    const cursorModelsOnly = provider('cursor', {
      buckets: [bucket(CURSOR_MODELS_BUCKET_NAME, 64, 43_200, 12 * DAY)]
    })
    const copilotPro = provider('copilot', {
      buckets: [
        bucket(COPILOT_AIC_BUCKET_NAME, 32, 43_200, 10 * DAY),
        bucket('Chat', 100, 43_200, 10 * DAY)
      ]
    })

    expect(getUsageHeadlineSection(cursorWithPlan)?.window).toBe(cursorWithPlan.monthly)
    expect(getUsageHeadlineSection(cursorModelsOnly)?.window).toBe(cursorModelsOnly.buckets![0])
    expect(getUsageHeadlineSection(copilotPro)?.window).toBe(copilotPro.buckets![0])
  })
})
