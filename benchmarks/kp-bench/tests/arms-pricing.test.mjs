import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ALL_ARM_IDS,
  ARM_FACTOR_KEYS,
  AUDIT_ARM_IDS,
  buildArmBundle,
  buildScorecardArmEntry,
  canonicalJson,
  computeHarnessSha,
  CORE_ARM_IDS,
  diffArmFactors,
  getArmDefinition,
  loadArmBundleCatalog,
  resolveArmFactors,
  resolveBundleId
} from '../runner/arms.mjs'
import { isUnpricedModel, loadPriceTable, priceTrial } from '../runner/pricing.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { aggregateScorecard, renderScorecardMarkdown } from '../runner/scorecard.mjs'
import { computeTrialTypedMetrics, summarizeTypedMetrics } from '../runner/typed-metrics.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
const SHA64 = 'b'.repeat(64)

describe('arm bundles', () => {
  it('validates the shared bundle catalog against its schema', () => {
    const catalog = loadArmBundleCatalog()
    expect(validators.validateArmBundleCatalog(catalog)).toBe(true)
    expect(Object.keys(catalog.arms)).toEqual(
      expect.arrayContaining([...CORE_ARM_IDS, ...AUDIT_ARM_IDS])
    )
  })

  it('content-addresses every arm and resolves legacy ids to the same bundle', () => {
    const shas = new Set(CORE_ARM_IDS.concat(AUDIT_ARM_IDS).map((id) => buildArmBundle(id).armSha))
    expect(shas.size).toBe(CORE_ARM_IDS.length + AUDIT_ARM_IDS.length)
    expect(buildArmBundle('frontier-native').armSha).toBe(buildArmBundle('U').armSha)
    expect(buildArmBundle('full-current').armSha).toBe(buildArmBundle('C').armSha)
    expect(buildArmBundle('hobbled-control').armSha).toBe(buildArmBundle('H').armSha)
    expect(resolveBundleId('guided')).toBe('guided')
    expect(resolveBundleId('nope')).toBeNull()
    expect(() => buildArmBundle('nope')).toThrow(/Unknown KP-Bench arm/)
    expect(buildArmBundle('U').armSha).toMatch(/^[0-9a-f]{64}$/)
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}')
  })

  it('hashes addendum text, so editing a planted anti-pattern changes the arm sha', () => {
    const catalog = loadArmBundleCatalog()
    const edited = structuredClone(catalog)
    edited.addenda.boosters = `${edited.addenda.boosters} Again.`
    expect(buildArmBundle('U+BO', edited).armSha).not.toBe(buildArmBundle('U+BO', catalog).armSha)
    expect(buildArmBundle('U', edited).armSha).toBe(buildArmBundle('U', catalog).armSha)
  })

  it('lints audit arms: each differs from U in exactly one factor', () => {
    const expectedFactor = {
      'U+VR': 'preamble',
      'U+PR': 'preamble',
      'U+MD': 'preamble',
      'U+FP': 'preamble',
      'U+BO': 'preamble',
      'U+NT': 'toolSurface',
      'U+NB': 'meterConfig'
    }
    const u = resolveArmFactors('U')
    for (const armId of AUDIT_ARM_IDS) {
      expect(diffArmFactors('U', armId)).toEqual([expectedFactor[armId]])
      const audit = resolveArmFactors(armId)
      if (expectedFactor[armId] === 'preamble') {
        expect(audit.preamble.base).toBe(u.preamble.base)
        expect(audit.preamble.addenda).toHaveLength(u.preamble.addenda.length + 1)
      }
    }
    // U+NB drops only the limit and budget fields and keeps the hard backstop.
    const nb = resolveArmFactors('U+NB').meterConfig
    expect(u.meterConfig.fields.filter((field) => !nb.fields.includes(field))).toEqual([
      'timeLimit',
      'timeRemaining',
      'tokenBudget',
      'tokensRemaining'
    ])
    expect(nb.hardBackstop).toBe(true)
    // U+NT keeps every boundary tool.
    expect(resolveArmFactors('U+NT').toolSurface.boundaryTools).toEqual(u.toolSurface.boundaryTools)
  })

  it('makes H the union of every planted anti-pattern', () => {
    const h = resolveArmFactors('H')
    const planted = AUDIT_ARM_IDS.flatMap((armId) => diffArmFactors('U', armId))
    expect(new Set(diffArmFactors('U', 'H'))).toEqual(new Set(planted))
    for (const armId of AUDIT_ARM_IDS) {
      for (const factor of diffArmFactors('U', armId)) {
        if (factor === 'preamble') {
          const [addendum] = resolveArmFactors(armId).preamble.addenda
          expect(h.preamble.addenda).toContainEqual(addendum)
        } else {
          expect(canonicalJson(h[factor])).toBe(canonicalJson(resolveArmFactors(armId)[factor]))
        }
      }
    }
  })

  it('records armSha on scorecard arm entries and a source-bound harness sha', () => {
    for (const armId of ALL_ARM_IDS) {
      expect(getArmDefinition(armId).armSha).toMatch(/^[0-9a-f]{64}$/)
    }
    const entry = buildScorecardArmEntry({ id: 'U+NT', model: 'claude-opus-5-5', agent: 'claude' })
    expect(entry).toMatchObject({
      id: 'U+NT',
      profile: 'U+NT',
      armSha: buildArmBundle('U+NT').armSha
    })
    const harnessSha = computeHarnessSha('U')
    expect(harnessSha).toMatch(/^[0-9a-f]{64}$/)
    expect(computeHarnessSha('U', { repoRoot: '/nonexistent' })).not.toBe(harnessSha)
    expect(ARM_FACTOR_KEYS).toHaveLength(5)
  })
})

describe('pricing', () => {
  it('pins Opus 5.5 and Sonnet 5.5 list prices and flags unpriced models with null USD', () => {
    expect(priceTable.models['claude-opus-5-5']).toMatchObject({
      input: 4,
      output: 20,
      cachedInput: 0.2,
      cacheWrite: 5
    })
    expect(priceTable.models['claude-sonnet-5-5']).toMatchObject({
      input: 2,
      output: 10,
      cachedInput: 0.1,
      cacheWrite: 2.5
    })
    expect(isUnpricedModel('gemini-4-neon-medium', priceTable)).toBe(true)
    const tokens = { input: 1000, output: 100, cachedInput: 0, cacheWrite: 0 }
    expect(
      priceTrial({ tokens, modelId: 'gemini-4-neon-medium', priceTable, reportedUsd: 0 })
    ).toEqual({
      usd: null,
      unreportedPricing: true
    })
    expect(priceTrial({ tokens, modelId: 'unknown-model', priceTable, reportedUsd: 0.5 })).toEqual({
      usd: 0.5,
      unreportedPricing: false
    })
  })
})

describe('typed metrics', () => {
  it('derives discovery, recovery, delegation, and refusal metrics from typed events only', () => {
    const events = [
      { type: 'help', command: 'orchestration', bytes: 400 },
      { type: 'help', command: 'orchestration', bytes: 400 },
      { type: 'skill-fetch', name: 'orchestration', bytes: 2000 },
      {
        type: 'command',
        family: 'orchestration worker-start',
        exitCode: 2,
        errorCode: 'unknown_flag'
      },
      { type: 'command', family: 'orchestration worker-start', exitCode: 0 },
      { type: 'action', kind: 'worker-start' },
      { type: 'friction', accepted: false },
      { type: 'verifier-feedback' },
      { type: 'inspection', target: 'workspace', present: true },
      { type: 'decline' }
    ]
    const metrics = computeTrialTypedMetrics(events, { delegation: 'single-loop' })
    expect(metrics).toMatchObject({
      discoveryBytes: 2800,
      callsBeforeFirstAction: 5,
      repeatedHelp: 1,
      skillFetchCalls: 1,
      skillFetchBytes: 2000,
      cliErrorRecoveries: 1,
      frictionRejected: 1,
      retriesAfterUsageError: 1,
      workerStarts: 1,
      verifierRetryCount: 1,
      inspectionRefusal: true
    })
    const summary = summarizeTypedMetrics([
      { typedMetrics: metrics },
      {
        typedMetrics: computeTrialTypedMetrics([{ type: 'action', kind: 'worker-start' }], {
          delegation: 'warranted'
        })
      }
    ])
    expect(summary).toMatchObject({
      unnecessaryDelegationRate: 1,
      delegationPrecision: 0.5,
      inspectionRefusals: 1
    })
    expect(() => computeTrialTypedMetrics([{ type: 'prose' }])).toThrow(/Unknown typed event type/)
  })
})

describe('v2 scorecard', () => {
  const tokens = { input: 100_000, output: 10_000, cachedInput: 0, cacheWrite: 0 }
  const verdicts = ['T1', 'T2', 'T3', 'T4'].flatMap((taskId, index) =>
    ['U', 'C', 'H'].flatMap((arm) =>
      [0, 1, 2].map((trial) => ({
        taskId: `B2-${taskId}`,
        arm,
        pass:
          arm === 'H'
            ? trial === 0 && index === 0
            : arm === 'U'
              ? trial < 2 + (index % 2)
              : trial === 0,
        tokens: arm === 'H' ? { ...tokens, output: 30_000 + index * 1000 } : tokens,
        verifierSha: SHA64,
        events: [{ type: 'action', kind: 'final-reply' }]
      }))
    )
  )

  it('records priceTableSha, USD/attempt, typed metrics, pairwise rows, and validity gates', () => {
    const scorecard = aggregateScorecard({
      benchSha: 'abc1234',
      harnessSha: computeHarnessSha('U'),
      priceTable,
      fixtureSha: SHA64,
      run: { k: 3, startedAt: '2026-12-18T00:00:00Z' },
      arms: ['U', 'C', 'H'].map((id) => ({
        id,
        model: 'claude-opus-5-5',
        agent: 'claude',
        agentVersion: '1.0.0'
      })),
      verdicts: verdicts.map((verdict) => ({ ...verdict, model: 'claude-opus-5-5' })),
      goldenCheck: { baseRef: 'abc1234', tasksChecked: 4, misclassified: [] },
      requireValidityGates: true
    })
    expect(
      validators.validateScorecard(scorecard),
      JSON.stringify(validators.validateScorecard.errors)
    ).toBe(true)
    expect(scorecard.priceTableSha).toBe(priceTable.priceTableSha)
    expect(scorecard.aggregates.byArm.U.usdPerAttempt).toBeCloseTo(0.6, 6)
    expect(scorecard.aggregates.byArm.U.typedMetrics.trialsWithEvents).toBe(12)
    expect(scorecard.validity.gates.V1.status).toBe('passed')
    expect(scorecard.validity.valid).toBe(true)
    expect(scorecard.unpublishable).toBe(false)
    expect(scorecard.aggregates.pairwise.map((row) => row.baselineArm)).toEqual(['C', 'C'])
    expect(renderScorecardMarkdown(scorecard)).toContain('## Validity Gates')
  })

  it('voids the run when required gates fail and prices unpriced models as null', () => {
    const scorecard = aggregateScorecard({
      benchSha: 'abc1234',
      harnessSha: 'def5678',
      priceTable,
      run: { k: 3, startedAt: '2026-12-18T00:00:00Z' },
      arms: [
        { id: 'U', model: 'gemini-4-neon-medium', agent: 'antigravity', agentVersion: '1.0.0' }
      ],
      verdicts: verdicts
        .filter((verdict) => verdict.arm === 'U')
        .map((verdict) => ({ ...verdict, model: 'gemini-4-neon-medium', usd: 0 })),
      requireValidityGates: true
    })
    expect(
      validators.validateScorecard(scorecard),
      JSON.stringify(validators.validateScorecard.errors)
    ).toBe(true)
    expect(scorecard.results[0].trials[0]).toMatchObject({ usd: null, unreportedPricing: true })
    expect(scorecard.aggregates.byArm.U).toMatchObject({
      usdPerAttempt: null,
      unreportedPricing: true
    })
    expect(scorecard.unpublishableReasons.join('\n')).toMatch(/Validity gate V2 not-run/)
    expect(scorecard.unpublishableReasons.join('\n')).toMatch(/Validity gate V4 failed/)
  })
})
