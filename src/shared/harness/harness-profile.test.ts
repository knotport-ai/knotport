import { describe, expect, it } from 'vitest'
import type { HarnessLiveModelCatalog } from './harness-model-capabilities'
import {
  HARNESS_PROFILE_KNOBS,
  HARNESS_PROFILES,
  harnessNestedWorkerMaxDepth,
  harnessProfileOrGuided,
  isHarnessIsolationReason,
  isHarnessProfile,
  resolveHarnessProfile
} from './harness-profile'
import { TOOL_OUTPUT_MAX_CHARS } from '../tool-output-limits'
import { NESTED_WORKER_MAX_DEPTH_DEFAULT } from '../orchestration/workers/nested-worker-depth'
import {
  BUNDLED_HARNESS_PROFILE_CATALOG,
  BUNDLED_HARNESS_PROFILE_SNAPSHOT,
  CATALOG_PROFILE_VALUES,
  type HarnessProfileCatalogDocument,
  type HarnessProfileCatalogSnapshot
} from './harness-profile-catalog'

// Model IDs here are synthetic on purpose: resolution must never depend on what a name looks like.
const LISTED_AT = Date.UTC(2026, 11, 1, 12, 0, 0)

function live(
  models: HarnessLiveModelCatalog['models'],
  agent = 'claude'
): HarnessLiveModelCatalog {
  return { agent, origin: 'probe', fetchedAt: LISTED_AT, models }
}

const thinkingEfforts = [{ value: 'low' }, { value: 'medium' }, { value: 'high' }]

function cached(document: Partial<HarnessProfileCatalogDocument>): HarnessProfileCatalogSnapshot {
  return {
    document: { ...BUNDLED_HARNESS_PROFILE_CATALOG, ...document },
    origin: 'user-cache',
    updatedAt: '2026-12-10T08:00:00.000Z'
  }
}

describe('resolveHarnessProfile', () => {
  it('lets an explicit flag win over every other source', () => {
    const resolution = resolveHarnessProfile({
      explicitProfile: 'guided',
      agent: 'claude',
      model: 'alpha-1',
      catalog: cached({ overrides: [{ model: 'alpha-1', profile: 'frontier-native' }] }),
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    })
    expect(resolution).toMatchObject({
      profile: 'guided',
      reason: 'explicit-flag',
      catalogSource: 'flag',
      catalogUpdatedAt: null,
      model: 'alpha-1',
      agent: 'claude'
    })
  })

  it('prefers a measured override over live capabilities', () => {
    const resolution = resolveHarnessProfile({
      agent: 'claude',
      model: 'ALPHA-1',
      catalog: cached({
        overrides: [{ model: 'alpha-1', profile: 'guided', evidence: 'scorecard 2026-12' }]
      }),
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    })
    expect(resolution).toMatchObject({
      profile: 'guided',
      reason: 'benchmark-override',
      catalogSource: 'override-user-cache',
      catalogUpdatedAt: '2026-12-10T08:00:00.000Z'
    })
    expect(resolution.detail).toContain('scorecard 2026-12')
  })

  it('takes an agent-scoped override over one for every agent, and ignores other agents', () => {
    const catalog = cached({
      overrides: [
        { model: 'beta', profile: 'guided' },
        { model: 'beta', agent: 'codex', profile: 'frontier-native' }
      ]
    })
    expect(resolveHarnessProfile({ agent: 'codex', model: 'beta', catalog }).profile).toBe(
      'frontier-native'
    )
    expect(resolveHarnessProfile({ agent: 'claude', model: 'beta', catalog }).profile).toBe(
      'guided'
    )
  })

  it('classifies a model from its live listing capabilities', () => {
    const resolution = resolveHarnessProfile({
      agent: 'claude',
      model: 'alpha-1',
      catalog: BUNDLED_HARNESS_PROFILE_SNAPSHOT,
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    })
    expect(resolution).toMatchObject({
      profile: 'frontier-native',
      reason: 'live-catalog-capability',
      catalogSource: 'live-provider-catalog',
      catalogUpdatedAt: new Date(LISTED_AT).toISOString(),
      capabilities: { effortParameter: true, extendedThinking: true }
    })
  })

  it('classifies a model that appears only in a later listing, with no catalog change', () => {
    const before = resolveHarnessProfile({
      agent: 'claude',
      model: 'gamma-next',
      catalog: BUNDLED_HARNESS_PROFILE_SNAPSHOT,
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    })
    expect(before.reason).toBe('fallback-guided')
    const after = resolveHarnessProfile({
      agent: 'claude',
      model: 'gamma-next',
      catalog: BUNDLED_HARNESS_PROFILE_SNAPSHOT,
      liveCatalog: live([
        { id: 'alpha-1', efforts: thinkingEfforts },
        { id: 'gamma-next', efforts: [{ value: 'medium' }, { value: 'max' }] }
      ])
    })
    expect(after).toMatchObject({ profile: 'frontier-native', reason: 'live-catalog-capability' })
  })

  it('resolves guided from live evidence when a model lacks a required capability', () => {
    const resolution = resolveHarnessProfile({
      agent: 'claude',
      model: 'small-1',
      liveCatalog: live([{ id: 'small-1', efforts: [] }])
    })
    expect(resolution).toMatchObject({ profile: 'guided', reason: 'live-catalog-capability' })
    expect(resolution.detail).toContain('effortParameter')
  })

  it('lays curated feed capabilities over the live listing', () => {
    const resolution = resolveHarnessProfile({
      agent: 'claude',
      model: 'alpha-1',
      catalog: cached({
        capabilities: [{ model: 'alpha-1', capabilities: { contextWindowTokens: 32_000 } }]
      }),
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    })
    expect(resolution).toMatchObject({ profile: 'guided', reason: 'live-catalog-capability' })
    expect(resolution.detail).toContain('32000')
  })

  it('classifies from the capability feed alone when the live listing is unavailable', () => {
    const resolution = resolveHarnessProfile({
      agent: 'codex',
      model: 'delta-2',
      catalog: cached({ capabilities: [{ model: 'delta-2', capabilities: { tier: 'frontier' } }] }),
      liveCatalog: null
    })
    expect(resolution).toMatchObject({
      profile: 'frontier-native',
      reason: 'live-catalog-capability',
      catalogSource: 'capability-feed-user-cache',
      catalogUpdatedAt: '2026-12-10T08:00:00.000Z'
    })
  })

  it('classifies the default model of the live listing when no model is named', () => {
    const resolution = resolveHarnessProfile({
      liveCatalog: live([
        { id: 'small-1', efforts: [] },
        { id: 'alpha-1', isDefault: true, efforts: thinkingEfforts }
      ])
    })
    expect(resolution).toMatchObject({
      model: 'alpha-1',
      agent: 'claude',
      profile: 'frontier-native'
    })
  })

  it('falls back to guided when offline with nothing cached', () => {
    const resolution = resolveHarnessProfile({
      agent: 'claude',
      model: 'alpha-1',
      catalog: BUNDLED_HARNESS_PROFILE_SNAPSHOT,
      liveCatalog: null
    })
    expect(resolution).toMatchObject({
      profile: 'guided',
      reason: 'fallback-guided',
      catalogSource: 'none',
      catalogUpdatedAt: null
    })
  })

  it('falls back to guided for an unknown model and for no model at all', () => {
    const listing = live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    expect(resolveHarnessProfile({ model: 'unknown-9', liveCatalog: listing }).reason).toBe(
      'fallback-guided'
    )
    expect(resolveHarnessProfile({}).reason).toBe('fallback-guided')
  })

  it('falls back when a listing could not observe the effort menu', () => {
    const resolution = resolveHarnessProfile({
      model: 'alpha-1',
      liveCatalog: live([{ id: 'alpha-1', efforts: [], effortsKnown: false }])
    })
    expect(resolution.reason).toBe('fallback-guided')
  })

  it('ignores a live listing for another agent', () => {
    const resolution = resolveHarnessProfile({
      agent: 'codex',
      model: 'alpha-1',
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }], 'claude')
    })
    expect(resolution.reason).toBe('fallback-guided')
  })

  it('is deterministic', () => {
    const input = {
      agent: 'claude',
      model: 'alpha-1',
      catalog: BUNDLED_HARNESS_PROFILE_SNAPSHOT,
      liveCatalog: live([{ id: 'alpha-1', efforts: thinkingEfforts }])
    }
    expect(resolveHarnessProfile(input)).toEqual(resolveHarnessProfile(input))
  })
})

describe('harness profile contract', () => {
  it('defines knobs for every profile', () => {
    expect(Object.keys(HARNESS_PROFILE_KNOBS).toSorted()).toEqual([...HARNESS_PROFILES].toSorted())
  })

  it('tunes nesting and tool output per profile, keeping the pre-profile defaults for guided', () => {
    expect(HARNESS_PROFILE_KNOBS['frontier-native']).toMatchObject({
      nestedWorkerDepthDefault: 2,
      toolOutputMaxChars: 60_000
    })
    expect(HARNESS_PROFILE_KNOBS.guided).toMatchObject({
      nestedWorkerDepthDefault: NESTED_WORKER_MAX_DEPTH_DEFAULT,
      toolOutputMaxChars: TOOL_OUTPUT_MAX_CHARS
    })
    expect(harnessProfileOrGuided(undefined)).toBe('guided')
  })

  it('applies a profile nesting default only under the default setting, never raising it', () => {
    const fallback = NESTED_WORKER_MAX_DEPTH_DEFAULT
    expect(harnessNestedWorkerMaxDepth(fallback, null)).toBe(fallback)
    expect(harnessNestedWorkerMaxDepth(fallback, 'guided')).toBe(fallback)
    expect(harnessNestedWorkerMaxDepth(fallback, 'frontier-native')).toBe(2)
    // A depth the user chose wins over any profile default.
    for (const chosen of [1, 3, 8]) {
      expect(harnessNestedWorkerMaxDepth(chosen, 'frontier-native')).toBe(chosen)
      expect(harnessNestedWorkerMaxDepth(chosen, 'guided')).toBe(chosen)
    }
  })

  it('keeps the catalog profile list in step with the contract', () => {
    expect([...CATALOG_PROFILE_VALUES]).toEqual([...HARNESS_PROFILES])
  })

  it('accepts only the declared profile and isolation values', () => {
    expect(isHarnessProfile('frontier-native')).toBe(true)
    expect(isHarnessProfile('frontier')).toBe(false)
    expect(isHarnessIsolationReason('verification')).toBe(true)
    expect(isHarnessIsolationReason('network')).toBe(false)
  })
})
