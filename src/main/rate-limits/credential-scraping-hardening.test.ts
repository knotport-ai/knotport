import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMainHttpClient } from '../network/http-client'
import { hmacProvenanceDigest } from './ephemeral-provenance-hmac'
import { hashDeepSeekConfig } from './service/service-deepseek-usage-fetch'
import {
  hashMiniMaxConfig,
  hashOpenCodeGoConfig,
  hashZcodePlanConfig
} from './service/service-full-cycle-fetchers'
import { fetchGeminiRateLimits } from './providers/gemini/gemini-usage-fetcher'
import { fetchActiveClaudeRateLimits } from './providers/claude/claude-active-usage-fetch'
import { readCursorAuthSession } from './providers/cursor/cursor-auth'
import { fetchCursorRateLimits } from './providers/cursor/cursor-fetcher'
import {
  consumeCodexRateLimitResetCredit,
  fetchCodexRateLimits
} from './providers/codex/codex-fetcher'
import { automaticAccountSwitchAfter } from '../../shared/settings/host-owned-settings'
import { switchAccountAfterLimit } from '../providers/accounts/automatic-account-switch'
import { createAntigravityFileCredentialBackend } from '../antigravity/native-file-credentials'
import { createAntigravityWslCredentialBackend } from '../antigravity/native-wsl-credentials'

afterEach(() => {
  setMainHttpClient(null)
})

describe('ephemeral HMAC provenance digests (P2-5)', () => {
  it('salts provenance digests with a per-process random key instead of unsalted SHA-256', () => {
    const secret = 'sk-test-secret-token-value'
    const unsalted = createHash('sha256').update(secret, 'utf8').digest('hex')

    const digestA = hmacProvenanceDigest(secret)
    const digestB = hmacProvenanceDigest(secret)
    const otherKeyDigest = hmacProvenanceDigest(secret, randomBytes(32))

    expect(digestA).toBe(digestB)
    expect(digestA).not.toBe(unsalted)
    expect(digestA).not.toContain(secret)
    expect(digestA).not.toBe(otherKeyDigest)
  })

  it('never embeds raw secrets or unsalted SHA-256 in rate-limit config hashes', () => {
    const apiKey = 'sk-live-provider-key-987654'
    const cookie = 'session_cookie=super_secret_value'
    const unsaltedKey = createHash('sha256').update(apiKey, 'utf8').digest('hex')
    const unsaltedCookie = createHash('sha256').update(cookie, 'utf8').digest('hex')

    const hashes = [
      hashDeepSeekConfig({ config: { apiKey, source: 'saved' }, error: null }),
      hashZcodePlanConfig({ config: { site: 'zai', apiKey }, error: null }),
      hashOpenCodeGoConfig({
        sessionCookie: cookie,
        workspaceIdOverride: 'ws-1',
        apiKey,
        apiKeyError: null,
        apiKeyReadSkipped: false
      }),
      hashMiniMaxConfig({
        config: {
          sessionCookie: cookie,
          groupId: 'g-1',
          models: 'general',
          endpoint: 'overseas',
          apiKey
        },
        error: null
      })
    ]

    for (const hash of hashes) {
      expect(hash).not.toContain(apiKey)
      expect(hash).not.toContain(cookie)
      expect(hash).not.toContain(unsaltedKey)
      expect(hash).not.toContain(unsaltedCookie)
    }
  })
})

describe('third-party credential scraping and spoofed usage fetchers removed (P0-3)', () => {
  it('makes zero outbound HTTP calls for Gemini, Claude, Cursor, and Codex backend-only usage', async () => {
    const fetchSpy = vi.fn()
    setMainHttpClient({ fetch: fetchSpy, proxySession: () => null })

    const tempCodexHome = mkdtempSync(join(tmpdir(), 'knotport-codex-no-scrape-'))
    try {
      writeFileSync(
        join(tempCodexHome, 'auth.json'),
        JSON.stringify({ tokens: { access_token: 'fake-token', account_id: 'acct-1' } })
      )

      const gemini = await fetchGeminiRateLimits(true)
      const claude = await fetchActiveClaudeRateLimits({
        authPreparation: { configDir: tempCodexHome, envPatch: {}, provenance: 'system' }
      })
      const cursorAuth = await readCursorAuthSession()
      const cursor = await fetchCursorRateLimits()
      const codexBackendOnly = await fetchCodexRateLimits({
        codexHomePath: tempCodexHome,
        backendUsageOnly: true
      })

      expect(gemini.status).toBe('unavailable')
      expect(claude.status).toBe('unavailable')
      expect(cursorAuth).toEqual({ status: 'missing' })
      expect(cursor.status).toBe('unavailable')
      expect(codexBackendOnly.status).toBe('unavailable')

      await expect(
        consumeCodexRateLimitResetCredit({
          codexHomePath: tempCodexHome,
          idempotencyKey: 'idem-1'
        })
      ).rejects.toThrow(/not supported/i)

      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      rmSync(tempCodexHome, { recursive: true, force: true })
    }
  })

  it('disables same-provider automatic multi-account rotation and Antigravity credential writes', async () => {
    expect(automaticAccountSwitchAfter({ automaticAccountSwitching: true }, 'claude')).toBe(
      Infinity
    )
    expect(automaticAccountSwitchAfter({ automaticAccountSwitching: true }, 'codex')).toBe(Infinity)
    expect(automaticAccountSwitchAfter({ automaticAccountSwitching: true }, 'antigravity')).toBe(
      Infinity
    )
    expect(
      await switchAccountAfterLimit(
        {
          provider: 'claude',
          cuts: [],
          isCurrent: () => true,
          commitAtCut: async (_cut, run) => run()
        },
        {}
      )
    ).toBeUndefined()

    const fileBackend = createAntigravityFileCredentialBackend(
      join(tmpdir(), 'knotport-agy-readonly-token')
    )
    expect(await fileBackend.automaticSelection?.()).toBe(false)
    await expect(fileBackend.write('{}', null)).rejects.toThrow(/disabled/i)

    const wslBackend = createAntigravityWslCredentialBackend('Ubuntu')
    expect(await wslBackend.automaticSelection?.()).toBe(false)
    await expect(wslBackend.write('{}', null)).rejects.toThrow(/disabled/i)
  })
})
