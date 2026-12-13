import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ClaudeRateLimitFetchOptions } from './claude-usage-fetch-options'
import {
  abortedClaudeRateLimitResult,
  claudeOAuthUsageDisabledResult,
  makeClaudeUsageResult
} from './claude-usage-result'
import { CLAUDE_PROFILE_MISSING_MESSAGE } from '../../../../shared/agent-accounts/claude/claude-profile-routing'
import { withUsageReadingAccount } from '../usage-reading-account'

/** Claude usage relies on live session status-line reports rather than scraping Keychain OAuth tokens. */
export async function fetchActiveClaudeRateLimits(
  options?: ClaudeRateLimitFetchOptions
): Promise<ProviderRateLimits> {
  return withUsageReadingAccount(
    readActiveClaudeRateLimits(options),
    options?.authPreparation?.readingAccount
  )
}

function readActiveClaudeRateLimits(options?: ClaudeRateLimitFetchOptions): ProviderRateLimits {
  const usageError = options?.authPreparation?.usageError
  if (usageError) {
    return makeClaudeUsageResult('error', usageError, {
      failureKind:
        usageError === CLAUDE_PROFILE_MISSING_MESSAGE ? 'missing-credentials' : 'usage-unavailable',
      attemptedSources: []
    })
  }
  if (options?.signal?.aborted) {
    return abortedClaudeRateLimitResult()
  }
  const base = claudeOAuthUsageDisabledResult()
  return {
    ...base,
    usageMetadata: {
      ...base.usageMetadata,
      authProvenance: options?.authPreparation?.provenance ?? 'system'
    }
  }
}
