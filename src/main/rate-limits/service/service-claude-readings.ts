import type {
  ClaudeLastReading,
  ProviderRateLimits
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { PersistedClaudeLiveRateLimitEntry } from '../providers/claude/claude-live-rate-limits-store'
import type { ClaudeLiveAuthSnapshot } from '../providers/claude/claude-live-usage-snapshot'
import { claudeOAuthUsageDisabledResult } from '../providers/claude/claude-usage-result'
import { withoutResetWindows } from './service-result-policy'

export function mergeClaudeReadings(
  previous: ClaudeLastReading | undefined,
  session: PersistedClaudeLiveRateLimitEntry['session'],
  weekly: PersistedClaudeLiveRateLimitEntry['weekly'],
  now: number
): ClaudeLastReading {
  const readings = { ...previous }
  for (const kind of ['session', 'weekly'] as const) {
    const window = kind === 'session' ? session : weekly
    if (window) {
      readings[kind] = {
        observedAt: window.observedAt ?? now,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt
      }
    }
  }
  return readings
}

export function toRehydratedClaudeLiveRateLimits(
  persisted: PersistedClaudeLiveRateLimitEntry,
  snapshot: ClaudeLiveAuthSnapshot,
  now: number
): ProviderRateLimits {
  const planType = persisted.planType ?? snapshot.planType
  return currentClaudeReading(
    {
      provider: 'claude',
      session: persisted.session,
      weekly: persisted.weekly,
      ...(planType ? { planType } : {}),
      updatedAt: persisted.updatedAt,
      error: null,
      status: 'ok',
      usageMetadata: {
        claudeLastReading: mergeClaudeReadings(
          undefined,
          persisted.session,
          persisted.weekly,
          persisted.updatedAt
        ),
        source: 'live-session',
        lastSuccessfulSource: 'live-session',
        authProvenance: snapshot.provenance,
        ...(snapshot.readingAccount ? { readingAccount: snapshot.readingAccount } : {})
      }
    },
    now
  )
}

export function currentClaudeReading(reading: ProviderRateLimits, now: number): ProviderRateLimits {
  if (reading.usageMetadata?.source !== 'live-session') {
    return reading
  }
  const current = withoutResetWindows(reading, now)
  if (current.session === reading.session && current.weekly === reading.weekly) {
    return reading
  }
  if (current.session || current.weekly) {
    return current
  }
  const expired = claudeOAuthUsageDisabledResult(reading.usageMetadata.claudeLastReading)
  return {
    ...expired,
    usageMetadata: {
      ...expired.usageMetadata,
      attemptedAccount: reading.usageMetadata.readingAccount,
      authProvenance: reading.usageMetadata.authProvenance
    }
  }
}

// A quiet session can cross a reset without another event or a visible polling cycle.
export function scheduleNextClaudeReset(
  readings: (ProviderRateLimits | null)[],
  expire: () => void
): ReturnType<typeof setTimeout> | undefined {
  let next = Infinity
  for (const reading of readings) {
    if (reading?.usageMetadata?.source !== 'live-session') {
      continue
    }
    for (const window of [reading.session, reading.weekly]) {
      if (window?.resetsAt != null) {
        next = Math.min(next, window.resetsAt)
      }
    }
  }
  if (!Number.isFinite(next)) {
    return undefined
  }
  const timer = setTimeout(expire, Math.max(0, Math.min(next - Date.now(), 2_147_483_647)))
  timer.unref?.()
  return timer
}
