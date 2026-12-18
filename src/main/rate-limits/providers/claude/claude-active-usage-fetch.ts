import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ClaudeRateLimitFetchOptions } from './claude-usage-fetch-options'
import {
  abortedClaudeRateLimitResult,
  claudeOAuthUsageDisabledResult,
  claudeAccountUsageError
} from './claude-usage-result'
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
    return claudeAccountUsageError(usageError)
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
