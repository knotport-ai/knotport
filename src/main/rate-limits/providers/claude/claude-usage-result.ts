import type {
  ClaudeLastReading,
  ProviderRateLimits,
  UsageRateLimitMetadata
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { CLAUDE_PROFILE_MISSING_MESSAGE } from '../../../../shared/agent-accounts/claude/claude-profile-routing'
import { CLAUDE_LIVE_SESSION_USAGE_MESSAGE } from '../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'

export function abortedClaudeRateLimitResult(): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error: 'Rate-limit fetch aborted',
    status: 'error'
  }
}

export function makeClaudeUsageResult(
  status: ProviderRateLimits['status'],
  error: string | null,
  metadata: UsageRateLimitMetadata
): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error,
    status,
    usageMetadata: metadata
  }
}

// Not idle: the meter draws idle as pending, and nothing here will settle it.
export function claudeOAuthUsageDisabledResult(history?: ClaudeLastReading): ProviderRateLimits {
  return makeClaudeUsageResult('unavailable', CLAUDE_LIVE_SESSION_USAGE_MESSAGE, {
    claudeSessionReason: history ? 'expired' : 'no-reading',
    ...(history ? { claudeLastReading: history } : {}),
    failureKind: 'usage-unavailable',
    attemptedSources: []
  })
}

// Account rows explain host/profile failures; usage keeps its generic message.
export function claudeUsageUnavailable(): ProviderRateLimits {
  return makeClaudeUsageResult('error', 'Claude usage is unavailable right now.', {
    failureKind: 'usage-unavailable',
    attemptedSources: []
  })
}

export function claudeAccountUsageError(message: string): ProviderRateLimits {
  // A preparation failure can contain private filesystem details.
  return makeClaudeUsageResult('error', 'Claude account unavailable.', {
    claudeSessionReason: 'account-error',
    failureKind:
      message === CLAUDE_PROFILE_MISSING_MESSAGE ? 'missing-credentials' : 'usage-unavailable',
    attemptedSources: []
  })
}
