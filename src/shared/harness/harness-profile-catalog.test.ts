import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BUNDLED_HARNESS_PROFILE_CATALOG,
  HARNESS_PROFILE_FEED_URL,
  parseHarnessProfileCatalog,
  readHarnessProfileCatalog
} from './harness-profile-catalog'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CONFIG_FILE = path.join(REPO_ROOT, 'config/harness-profiles.jsonc')

describe('harness profile catalog', () => {
  it('bundles exactly the published config/harness-profiles.jsonc', () => {
    const published = parseHarnessProfileCatalog(readFileSync(CONFIG_FILE, 'utf8'))
    expect(published).toEqual(BUNDLED_HARNESS_PROFILE_CATALOG)
    expect(published.refresh.url).toBe(HARNESS_PROFILE_FEED_URL)
  })

  it('ships rules and a refresh feed, not model lists', () => {
    expect(BUNDLED_HARNESS_PROFILE_CATALOG.overrides).toEqual([])
    expect(BUNDLED_HARNESS_PROFILE_CATALOG.capabilities).toEqual([])
    expect(BUNDLED_HARNESS_PROFILE_CATALOG.rules.requiredCapabilities.length).toBeGreaterThan(0)
  })

  it('reads overrides and curated capabilities from a refreshed document', () => {
    const document = parseHarnessProfileCatalog(`{
      // A refreshed copy may carry measured overrides and curated facts.
      "version": 1,
      "refresh": { "url": null, "ttlSeconds": 3600 },
      "rules": { "thinkingEffortLevels": ["high"], "minContextWindowTokens": 1000, "requiredCapabilities": ["effortParameter"] },
      "overrides": [{ "model": "alpha-1", "profile": "guided", "evidence": "scorecard" }],
      "capabilities": [{ "model": "alpha-1", "agent": "codex", "capabilities": { "tier": "frontier" } }],
      "futureField": true,
    }`)
    expect(document.overrides).toEqual([
      { model: 'alpha-1', profile: 'guided', evidence: 'scorecard' }
    ])
    expect(document.capabilities[0]).toEqual({
      model: 'alpha-1',
      agent: 'codex',
      capabilities: { tier: 'frontier' }
    })
  })

  it('rejects malformed or unsafe documents', () => {
    expect(() => parseHarnessProfileCatalog('{ "version": ')).toThrow(/not valid JSONC/)
    expect(() =>
      readHarnessProfileCatalog({ ...BUNDLED_HARNESS_PROFILE_CATALOG, version: 2 })
    ).toThrow(/version/)
    expect(() =>
      readHarnessProfileCatalog({
        ...BUNDLED_HARNESS_PROFILE_CATALOG,
        refresh: { url: 'http://example.invalid/feed.jsonc', ttlSeconds: 3600 }
      })
    ).toThrow(/refresh\.url/)
    expect(() =>
      readHarnessProfileCatalog({
        ...BUNDLED_HARNESS_PROFILE_CATALOG,
        overrides: [{ model: 'alpha-1', profile: 'turbo' }]
      })
    ).toThrow(/overrides/)
  })
})
