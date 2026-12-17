import { expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { scanModels } from './selector'

const windowAt = (usedPercent: number) => ({
  usedPercent,
  windowMinutes: 300,
  resetsAt: null,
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
it('rejects stale, disabled, held, unknown and exhausted windows even with paid overage', () => {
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
    { session: null, weekly: null },
    { updatedAt: 1 },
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
  expect(pick()[0].agentId).toBe('antigravity')
})

it('requires measured Gemini windows even when overall Antigravity quota looks healthy', () => {
  const state = createEmptyRateLimitState({ antigravity: reading('antigravity', 10) })
  expect(scanModels(state, {}, new Set())).toEqual([])
  state.codex = reading('codex', 50)
  expect(
    scanModels(state, { defaultTuiAgent: 'antigravity' }, new Set()).map((entry) => entry.agentId)
  ).toEqual(['codex'])
  state.antigravity!.buckets = [{ ...windowAt(10), id: '3p-weekly', name: 'Other' }]
  expect(scanModels(state, {}, new Set()).map((entry) => entry.agentId)).toEqual(['codex'])
})
