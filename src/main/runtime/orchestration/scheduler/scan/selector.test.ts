import { expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { claudeOAuthUsageDisabledResult } from '../../../../rate-limits/providers/claude/claude-usage-result'
import { planScanModels, scanModels } from './selector'

const windowAt = (usedPercent: number, resetsAt: number | null = null) => ({
  usedPercent,
  windowMinutes: 300,
  resetsAt,
  resetDescription: null
})
function reading(provider: ProviderRateLimits['provider'], weekly = 20): ProviderRateLimits {
  return {
    provider,
    session: windowAt(10),
    weekly: windowAt(weekly),
    status: 'ok',
    updatedAt: Date.now(),
    error: null
  }
}
function gemini(usedPercent: number, updatedAt = Date.now()): ProviderRateLimits {
  return {
    ...reading('antigravity', 5),
    updatedAt,
    buckets: [
      { ...windowAt(usedPercent), name: 'Gemini', id: 'gemini-weekly' },
      { ...windowAt(100), name: 'Other', id: '3p-weekly' }
    ]
  }
}
const order = (entries: { agentId: string; measured: boolean }[]) =>
  entries.map(({ agentId, measured }) => `${agentId}:${measured ? 'measured' : 'unmeasured'}`)

it('rejects disabled, held, signed-out, refused and spent providers even with paid overage', () => {
  const state = createEmptyRateLimitState({ codex: reading('codex') })
  const available = reading('codex')
  const pick = () => scanModels(state, {}, new Set())
  expect(scanModels(state, { disabledTuiAgents: ['codex'] }, new Set())).toEqual([])
  expect(scanModels(state, {}, new Set(['codex']))).toEqual([])
  expect(
    scanModels(
      state,
      { accountCooldowns: { codex: { 'codex-system-default': Date.now() + 60000 } } },
      new Set()
    )
  ).toEqual([])
  const changes: Partial<ProviderRateLimits>[] = [
    { status: 'unavailable' },
    { status: 'fetching' },
    { usageMetadata: { failureKind: 'missing-credentials' } },
    { usageMetadata: { retryAtMs: Date.now() + 60000 } },
    { liveLimit: { until: Date.now() + 60000 } },
    { session: windowAt(95) },
    { weekly: windowAt(Number.NaN) },
    {
      weekly: windowAt(100),
      extraUsage: {
        enabled: true,
        disabledReason: null,
        resetsAt: null,
        unit: 'credits',
        balance: 12,
        unlimited: false
      }
    }
  ]
  for (const change of changes) {
    state.codex = { ...available, ...change }
    expect(pick()).toEqual([])
  }
  state.antigravity = {
    ...reading('antigravity'),
    buckets: [
      { ...windowAt(100), name: 'Gemini', id: 'gemini-weekly' },
      { ...windowAt(1), name: 'Other', id: '3p-5h' }
    ]
  }
  expect(pick()).toEqual([])
  state.antigravity.buckets![0].usedPercent = 10
  expect(pick()[0]).toMatchObject({ agentId: 'antigravity', measured: true, remaining: 90 })
})

it('treats a spent Codex week as spent but never an unmeasured Claude, and prefers measured Gemini headroom', () => {
  // The owner's bar: Codex weekly 100%, Antigravity Gemini 22%, Claude waiting for a session (--).
  const state = createEmptyRateLimitState({
    codex: reading('codex', 100),
    antigravity: gemini(22),
    claude: claudeOAuthUsageDisabledResult()
  })
  const plan = planScanModels(state, {}, new Set(), Date.now(), { agent: 'codex' })
  expect(order(plan.candidates)).toEqual(['antigravity:measured', 'claude:unmeasured'])
  expect(plan.candidates[0]).toMatchObject({ model: 'gemini-4-neon-low', remaining: 78 })
  expect(plan.candidates[1]).toMatchObject({ model: 'haiku' })
  expect(plan.skipped).toEqual([{ agentId: 'codex', reason: 'exhausted' }])
  // With Gemini spent too, the unmeasured Claude still runs the scan.
  state.antigravity = gemini(97)
  expect(order(scanModels(state, {}, new Set()))).toEqual(['claude:unmeasured'])
  // A refusal recorded for Claude moves the scan on, and nothing left defers it.
  expect(scanModels(state, {}, new Set(['claude']))).toEqual([])
})

it('keeps a background-paused reading as its last known level and refills a window past its reset', () => {
  const twoHoursAgo = Date.now() - 2 * 3600000
  const state = createEmptyRateLimitState({
    antigravity: gemini(22, twoHoursAgo),
    codex: { ...reading('codex', 100), weekly: windowAt(100, Date.now() - 1000) }
  })
  expect(order(scanModels(state, {}, new Set()))).toEqual([
    'codex:measured',
    'antigravity:unmeasured'
  ])
  expect(scanModels(state, {}, new Set())[0].remaining).toBe(90)
  // Stale and spent with a reset still ahead remains spent.
  state.antigravity = gemini(99, twoHoursAgo)
  state.antigravity.buckets![0].resetsAt = Date.now() + 3600000
  expect(order(scanModels(state, {}, new Set()))).toEqual(['codex:measured'])
})

it('reads Claude session history only until its reset, and orders unmeasured providers by preference', () => {
  const now = Date.now()
  const spent = claudeOAuthUsageDisabledResult({
    weekly: { observedAt: now - 60000, usedPercent: 99, resetsAt: now + 3600000 }
  })
  const state = createEmptyRateLimitState({ claude: spent })
  expect(planScanModels(state, {}, new Set()).skipped).toEqual([
    { agentId: 'codex', reason: 'no-reading' },
    { agentId: 'antigravity', reason: 'no-reading' },
    { agentId: 'claude', reason: 'exhausted' }
  ])
  state.claude = claudeOAuthUsageDisabledResult({
    weekly: { observedAt: now - 7200000, usedPercent: 99, resetsAt: now - 60000 }
  })
  expect(order(scanModels(state, {}, new Set()))).toEqual(['claude:unmeasured'])
  // An Antigravity login with no Gemini pool reading is a fallback behind a measured provider.
  state.antigravity = { ...reading('antigravity', 10), buckets: [] }
  state.codex = reading('codex', 50)
  expect(order(scanModels(state, { defaultTuiAgent: 'antigravity' }, new Set()))).toEqual([
    'codex:measured',
    'antigravity:unmeasured',
    'claude:unmeasured'
  ])
  expect(order(scanModels(state, {}, new Set()))).toEqual([
    'codex:measured',
    'claude:unmeasured',
    'antigravity:unmeasured'
  ])
})
