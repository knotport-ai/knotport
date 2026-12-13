import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { CursorAuthReadResult } from './cursor-auth'

/** Cursor has no official standalone usage API; do not scrape third-party credentials or forge dashboard cookies. */
export async function fetchCursorRateLimits(
  _options: { signal?: AbortSignal; authReadResult?: CursorAuthReadResult } = {}
): Promise<ProviderRateLimits> {
  return {
    provider: 'cursor',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error: 'Cursor usage reporting is not available',
    status: 'unavailable',
    usageMetadata: { failureKind: 'usage-unavailable' }
  }
}
