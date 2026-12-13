import { afterEach, expect, it, vi } from 'vitest'
import { setMainHttpClient } from '../../../network/http-client'
import { fetchActiveClaudeRateLimits } from './claude-active-usage-fetch'

afterEach(() => {
  setMainHttpClient(null)
})

it('returns unavailable without scraping Keychain credentials or calling api.anthropic.com', async () => {
  const fetchSpy = vi.fn()
  setMainHttpClient({
    fetch: fetchSpy,
    proxySession: () => null
  })

  const usage = await fetchActiveClaudeRateLimits({
    authPreparation: { configDir: '/tmp/claude', envPatch: {}, provenance: 'system' }
  })

  expect(fetchSpy).not.toHaveBeenCalled()
  expect(usage.provider).toBe('claude')
  expect(usage.status).toBe('unavailable')
  expect(usage.usageMetadata?.failureKind).toBe('usage-unavailable')
})
