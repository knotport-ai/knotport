import { usageLimitStopOf } from './bot-usage-limit-stop'
import { describe, expect, it } from 'vitest'
import { createEmptyRateLimitState } from '../agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../agent-usage/rate-limits/rate-limit-types'
import { getDefaultSettings } from '../knotport-profiles/constants'
import { resolveHostOwnedSetting } from '../settings/host-owned-settings'
import {
  availableDefaultAgent,
  BOT_AUTH_FAILURE_KINDS,
  BOT_START_FAILURE_KINDS,
  BOT_TRANSIENT_FAILURE_KINDS,
  FAILOVER_CAUSE_WORDS,
  formatProviderFailoverNotice,
  isAutoSwitchProviderOnLimitEnabled,
  isProviderAuthenticated,
  isProviderRateLimited,
  isUsageLimitError,
  parseProviderFailoverNotice,
  providerRemainingHeadroomPercent,
  selectHealthyFallbackProvider,
  type ProviderFailoverCause
} from './provider-failover'

const NOW = 1_765_300_000_000
const FUTURE = NOW + 60 * 60 * 1000
const PAST = NOW - 60 * 1000

function makeLimits(
  provider: ProviderRateLimits['provider'],
  overrides: Partial<ProviderRateLimits> = {}
): ProviderRateLimits {
  return {
    provider,
    session: null,
    weekly: null,
    updatedAt: NOW,
    error: null,
    status: 'ok',
    ...overrides
  }
}

function makeState(overrides: Partial<RateLimitState> = {}): RateLimitState {
  return {
    ...createEmptyRateLimitState(),
    ...overrides
  }
}

it('drops an older provider stop from bot rows and worker badges immediately', () => {
  const usageLimitContinue = {
    turnItemId: 'legacy:claude:chat:turn',
    resetsAt: FUTURE,
    state: 'off' as const
  }
  expect(usageLimitStopOf({ agent: 'codex', usageLimitContinue }, NOW)).toBeNull()
  expect(usageLimitStopOf({ agent: 'claude', usageLimitContinue }, NOW)).toEqual({
    at: FUTURE,
    auto: false
  })
})

describe('availableDefaultAgent', () => {
  const reading = (provider: ProviderRateLimits['provider'], usedPercent: number) =>
    makeLimits(provider, {
      session: { usedPercent, windowMinutes: 300, resetsAt: null, resetDescription: null }
    })
  it('skips full defaults, never choosing an unknown, signed-out or unavailable agent', () => {
    const state = makeState({
      claude: reading('claude', 100),
      codex: reading('codex', 46),
      gemini: reading('gemini', 11)
    })
    const ready = ['claude', 'codex', 'gemini', 'grok'] as const
    expect(availableDefaultAgent('claude', ready, state, true)).toBe('gemini')
    expect(availableDefaultAgent('claude', ready, state, false)).toBe('claude')
    state.gemini = makeLimits('gemini', {
      status: 'error',
      usageMetadata: { failureKind: 'missing-credentials' }
    })
    expect(availableDefaultAgent('claude', ready, state, true)).toBe('codex')
    state.codex = reading('codex', 100)
    expect(availableDefaultAgent('claude', ready, state, true)).toBe('claude')
  })

  it('expires live and cached throttles on their own deadlines and rejects crossed readings', () => {
    const state = makeState({
      liveLimits: { claude: { until: FUTURE } },
      claude: reading('claude', 34),
      codex: makeLimits('codex', {
        status: 'error',
        usageMetadata: { failureKind: 'rate-limited', retryAtMs: FUTURE }
      })
    })
    for (const agent of ['claude', 'codex'] as const) {
      expect(isProviderRateLimited(agent, state, NOW)).toBe(true)
      expect(isProviderRateLimited(agent, state, FUTURE)).toBe(false)
    }
    expect(isProviderRateLimited('codex', makeState({ codex: reading('claude', 100) }), NOW)).toBe(
      false
    )
  })
})

describe('autoSwitchProviderOnLimit default setting', () => {
  it('defaults to true in global settings, helper, and host-owned fallbacks', () => {
    expect(getDefaultSettings('~').autoSwitchProviderOnLimit).toBe(true)
    expect(isAutoSwitchProviderOnLimitEnabled(undefined)).toBe(true)
    expect(isAutoSwitchProviderOnLimitEnabled({})).toBe(true)
    expect(isAutoSwitchProviderOnLimitEnabled({ autoSwitchProviderOnLimit: true })).toBe(true)
    expect(isAutoSwitchProviderOnLimitEnabled({ autoSwitchProviderOnLimit: false })).toBe(false)
    expect(resolveHostOwnedSetting({}, 'autoSwitchProviderOnLimit')).toBe(true)
    expect(
      resolveHostOwnedSetting({ autoSwitchProviderOnLimit: false }, 'autoSwitchProviderOnLimit')
    ).toBe(false)
  })
})

describe('selectHealthyFallbackProvider', () => {
  it('returns null on pre-flight when the current provider still has headroom', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        session: { usedPercent: 40, windowMinutes: 300, resetsAt: FUTURE, resetDescription: null },
        weekly: { usedPercent: 55, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      antigravity: makeLimits('antigravity', {
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini models',
            usedPercent: 10,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          }
        ]
      })
    })
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'antigravity'],
        rateLimits,
        now: NOW
      })
    ).toBeNull()
  })

  it('switches from exhausted claude (100% weekly) to healthy antigravity when Gemini pool has headroom even if 3p pool is spent', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      antigravity: makeLimits('antigravity', {
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini models',
            usedPercent: 15,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          },
          {
            id: '3p-weekly',
            name: 'Claude/GPT',
            group: '3p models',
            usedPercent: 100,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          }
        ]
      })
    })

    expect(isProviderRateLimited('claude', rateLimits, NOW)).toBe(true)
    expect(isProviderRateLimited('antigravity', rateLimits, NOW)).toBe(false)
    expect(providerRemainingHeadroomPercent('antigravity', rateLimits, NOW)).toBe(85)

    const result = selectHealthyFallbackProvider({
      currentAgent: 'claude',
      readyAgents: ['claude', 'antigravity'],
      rateLimits,
      now: NOW
    })
    expect(result).toEqual({
      agent: 'antigravity',
      remainingPercent: 85,
      reason: 'pre-flight'
    })
  })

  it('keeps antigravity healthy when derived session rollup is 100% from 3p-5h while Gemini pool has headroom', () => {
    const rateLimits = makeState({
      antigravity: makeLimits('antigravity', {
        session: { usedPercent: 100, windowMinutes: 300, resetsAt: FUTURE, resetDescription: null },
        weekly: { usedPercent: 36, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null },
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini models',
            group: 'Gemini models',
            usedPercent: 24,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          },
          {
            id: '3p-weekly',
            name: 'Claude/GPT models · Weekly',
            group: 'Claude/GPT models',
            usedPercent: 36,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          },
          {
            id: '3p-5h',
            name: 'Claude/GPT models · 5h',
            group: 'Claude/GPT models',
            usedPercent: 100,
            windowMinutes: 300,
            resetsAt: FUTURE,
            resetDescription: null
          }
        ]
      })
    })

    expect(isProviderRateLimited('antigravity', rateLimits, NOW)).toBe(false)
    expect(providerRemainingHeadroomPercent('antigravity', rateLimits, NOW)).toBe(76)
  })

  it('skips exhausted, unauthenticated, and non-ready providers and ranks healthy ones by remaining headroom', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      // Unauthenticated (missing credentials) — must be skipped.
      gemini: makeLimits('gemini', {
        status: 'error',
        error: 'Not signed in',
        usageMetadata: { failureKind: 'missing-credentials' }
      }),
      // Exhausted — must be skipped.
      grok: makeLimits('grok', {
        monthly: {
          usedPercent: 100,
          windowMinutes: 43200,
          resetsAt: FUTURE,
          resetDescription: null
        }
      }),
      // Healthy with 60% remaining (bottlenecked by weekly at 40% used).
      codex: makeLimits('codex', {
        session: { usedPercent: 10, windowMinutes: 300, resetsAt: FUTURE, resetDescription: null },
        weekly: { usedPercent: 40, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      // Healthy with 80% remaining — should outrank codex.
      antigravity: makeLimits('antigravity', {
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini',
            usedPercent: 20,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          }
        ]
      })
    })

    expect(isProviderAuthenticated('gemini', rateLimits)).toBe(false)
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'gemini', 'grok', 'codex', 'antigravity'],
        rateLimits,
        now: NOW
      })
    ).toEqual({
      agent: 'antigravity',
      remainingPercent: 80,
      reason: 'pre-flight'
    })

    // If antigravity was already tried (excluded), codex is chosen next.
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'gemini', 'grok', 'codex', 'antigravity'],
        rateLimits,
        excludeAgents: ['antigravity'],
        now: NOW
      })
    ).toEqual({
      agent: 'codex',
      remainingPercent: 60,
      reason: 'pre-flight'
    })

    // Never picks a provider that is not installed/ready even if it has rate-limit data.
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'codex'],
        rateLimits,
        now: NOW
      })
    ).toEqual({
      agent: 'codex',
      remainingPercent: 60,
      reason: 'pre-flight'
    })
  })

  it('returns null when all installed signed-in providers are exhausted', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      codex: makeLimits('codex', {
        session: { usedPercent: 100, windowMinutes: 300, resetsAt: FUTURE, resetDescription: null }
      }),
      antigravity: makeLimits('antigravity', {
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini',
            usedPercent: 100,
            windowMinutes: 10080,
            resetsAt: FUTURE,
            resetDescription: null
          }
        ]
      })
    })
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'codex', 'antigravity'],
        rateLimits,
        now: NOW
      })
    ).toBeNull()
  })

  it('treats expired reset windows as refreshed and overage-backed accounts as not exhausted', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: PAST, resetDescription: null }
      }),
      codex: makeLimits('codex', {
        weekly: {
          usedPercent: 100,
          windowMinutes: 10080,
          resetsAt: FUTURE,
          resetDescription: null
        },
        extraUsage: {
          enabled: true,
          disabledReason: null,
          resetsAt: null,
          unit: 'credits',
          balance: 50,
          unlimited: false
        }
      })
    })
    expect(isProviderRateLimited('claude', rateLimits, NOW)).toBe(false)
    expect(isProviderRateLimited('codex', rateLimits, NOW)).toBe(false)
  })

  it('supports reactive forceSwitch even if cached rateLimits had not flagged currentAgent yet', () => {
    const rateLimits = makeState({
      claude: makeLimits('claude', {
        weekly: { usedPercent: 80, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      }),
      codex: makeLimits('codex', {
        weekly: { usedPercent: 25, windowMinutes: 10080, resetsAt: FUTURE, resetDescription: null }
      })
    })
    expect(
      selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'codex'],
        rateLimits,
        forceSwitch: true,
        now: NOW
      })
    ).toEqual({
      agent: 'codex',
      remainingPercent: 75,
      reason: 'reactive'
    })
  })

  it('identifies usage limit errors and formats crisp notices', () => {
    expect(isUsageLimitError(new Error('Bot turn failed: usageLimitReached'))).toBe(true)
    expect(isUsageLimitError({ kind: 'usageLimitReached' })).toBe(true)
    expect(isUsageLimitError(new Error('Rate limit exceeded'))).toBe(true)
    expect(isUsageLimitError(new Error('Network timeout'))).toBe(false)
    expect(formatProviderFailoverNotice('claude', 'antigravity')).toBe(
      'Switched to Antigravity (Claude reached its usage limit)'
    )
  })
})

describe('provider failover causes', () => {
  it('words every cause the same way in a notice and reads each notice back', () => {
    const causes: ProviderFailoverCause[] = [
      'quota',
      'throttle',
      'start-failed',
      'auth',
      'transient'
    ]
    for (const cause of causes) {
      const notice = formatProviderFailoverNotice('claude', 'codex', cause)
      expect(notice).toBe(`Switched to Codex (Claude ${FAILOVER_CAUSE_WORDS[cause]})`)
      expect(parseProviderFailoverNotice(notice)).toEqual({
        fromLabel: 'Claude',
        toLabel: 'Codex',
        reason: `Claude ${FAILOVER_CAUSE_WORDS[cause]}`
      })
    }
    const withReset = formatProviderFailoverNotice('claude', 'codex', 'quota', '3:00 PM')
    expect(withReset).toBe('Switched to Codex (Claude reached its usage limit, resets 3:00 PM)')
    expect(parseProviderFailoverNotice(withReset)?.reason).toBe(
      'Claude reached its usage limit, resets 3:00 PM'
    )
    // A reset only rides on a spent quota.
    expect(formatProviderFailoverNotice('claude', 'codex', 'auth', '3:00 PM')).toBe(
      'Switched to Codex (Claude needs to be signed in again)'
    )
    expect(parseProviderFailoverNotice('Switched to Codex because it felt like it')).toBeNull()
  })

  it('sorts failure kinds into the causes failover acts on, and leaves a Stop out of all of them', () => {
    expect(BOT_AUTH_FAILURE_KINDS.has('notSignedIn')).toBe(true)
    for (const kind of ['cliMissing', 'providerStartFailed', 'agentCommandNotRunnable']) {
      expect(BOT_START_FAILURE_KINDS.has(kind)).toBe(true)
    }
    for (const kind of ['providerUnavailable', 'providerResponseFailed', 'providerExited']) {
      expect(BOT_TRANSIENT_FAILURE_KINDS.has(kind)).toBe(true)
    }
    for (const kind of ['cancelled', 'usageLimitReached', 'commandRefused', 'providerRetrying']) {
      expect(
        BOT_AUTH_FAILURE_KINDS.has(kind) ||
          BOT_START_FAILURE_KINDS.has(kind) ||
          BOT_TRANSIENT_FAILURE_KINDS.has(kind)
      ).toBe(false)
    }
  })
})
