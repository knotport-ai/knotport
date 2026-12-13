import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isCodexApiKeyRateLimitError } from '../../../../shared/agent-accounts/codex/codex-auth-errors'
import type { CodexRateLimitFetchOptions } from './codex-rate-limit-fetch-options'

/** Marks Codex's API-key usage rejection as "usage unavailable" so no surface asks a signed-in API-key home to sign in. */
export async function classifyCodexApiKeyUsageRejection(
  result: ProviderRateLimits,
  options: CodexRateLimitFetchOptions | undefined
): Promise<ProviderRateLimits> {
  if (!isCodexApiKeyRateLimitError(result.error) || options?.signal?.aborted) {
    return result
  }
  return {
    ...result,
    usageMetadata: { ...result.usageMetadata, failureKind: 'usage-unavailable' }
  }
}
