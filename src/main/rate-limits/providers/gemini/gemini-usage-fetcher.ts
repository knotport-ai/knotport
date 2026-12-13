import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'

/** Gemini CLI has no official standalone usage endpoint; keep usage unavailable without scraping third-party OAuth credentials. */
export async function fetchGeminiRateLimits(
  _geminiCliOAuthEnabled = false,
  _signal?: AbortSignal
): Promise<ProviderRateLimits> {
  return {
    provider: 'gemini',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error: 'Gemini CLI usage reporting is not available',
    status: 'unavailable',
    usageMetadata: { failureKind: 'usage-unavailable' }
  }
}
