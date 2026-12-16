import { expect, it, vi } from 'vitest'
import { ProviderLimitLedger } from './provider-limit-ledger'
import { journalItemProvider } from '../../../shared/agent-session/journal/agent-session-journal-item-key'

it('publishes only active request limits and expires them without an additional grace period', () => {
  let now = 100
  const ledger = new ProviderLimitLedger(() => now)
  const listener = vi.fn()
  const release = ledger.subscribe(listener)
  ledger.record('claude', 'quota', 200)
  ledger.record('codex', 'start-failed')
  expect(ledger.liveLimits()).toEqual({ claude: { until: 200, resetsAt: 200 } })
  now = 200
  ledger.record('claude', 'quota', 199)
  expect(ledger.liveLimits()).toEqual({})
  ledger.record('gemini', 'throttle')
  expect(ledger.liveLimits().gemini.until).toBeGreaterThan(now)
  ledger.succeeded('gemini')
  expect(ledger.liveLimits()).toEqual({})
  release()
  expect(listener).toHaveBeenCalledTimes(4)
})

it('reads provider identity from immutable turn keys, never a client placeholder', () => {
  expect(journalItemProvider('legacy:claude:session:turn')).toBe('claude')
  expect(journalItemProvider('legacy:antigravity:session:turn')).toBe('antigravity')
  expect(journalItemProvider('codex:thread:turn:0')).toBe('codex')
  expect(journalItemProvider('knotport:local')).toBeUndefined()
})
