import { describe, expect, it } from 'vitest'
import {
  calibrateLogitMean,
  populationPassRate,
  simulateClusterPower
} from '../runner/cluster-power.mjs'
import {
  exactMcNemarOneSided,
  geometricMeanRatioInterval,
  pairedMeanInterval,
  studentTCdf,
  studentTQuantile
} from '../runner/paired-statistics.mjs'
import { comparePairedArms, computePairwiseComparisons } from '../runner/pairwise-comparison.mjs'
import { wilson95 } from '../runner/scorecard.mjs'
import {
  evaluateDiscriminatingTasks,
  evaluateGoldenEndStates,
  evaluatePositiveControl,
  evaluateProvenancePins,
  evaluateValidityGates
} from '../runner/validity-gates.mjs'

const SHA64 = 'a'.repeat(64)

function entry(taskId, arm, passes, usd, k = 3) {
  const trials = Array.from({ length: k }, (_, index) => ({ pass: index < passes, usd }))
  return {
    taskId,
    arm,
    trials,
    passPow3: passes === k,
    passAt1: Number((passes / k).toFixed(4)),
    wilson95: wilson95(passes, k),
    verifierSha: SHA64
  }
}

function byTask(entries) {
  return new Map(entries.map((item) => [item.taskId, item]))
}

describe('paired statistics primitives', () => {
  it('matches published Student t quantiles and is symmetric', () => {
    expect(studentTQuantile(0.975, 1)).toBeCloseTo(12.7062, 3)
    expect(studentTQuantile(0.975, 10)).toBeCloseTo(2.2281, 3)
    expect(studentTQuantile(0.975, 30)).toBeCloseTo(2.0423, 3)
    expect(studentTCdf(0, 7)).toBeCloseTo(0.5, 10)
    expect(studentTCdf(-2, 9) + studentTCdf(2, 9)).toBeCloseTo(1, 10)
  })

  it('builds paired mean intervals, collapsing a zero-variance sample onto its mean', () => {
    const interval = pairedMeanInterval([0.1, 0.2, 0.3, 0.4])
    expect(interval.mean).toBeCloseTo(0.25, 6)
    expect(interval.ciLower).toBeLessThan(interval.mean)
    expect(interval.ciUpper).toBeGreaterThan(interval.mean)
    expect(pairedMeanInterval([0.2, 0.2, 0.2])).toMatchObject({
      ciLower: 0.2,
      ciUpper: 0.2,
      pOneSided: 0
    })
    expect(pairedMeanInterval([0.5])).toMatchObject({ n: 1, mean: 0.5, ciLower: null })
    expect(pairedMeanInterval([])).toMatchObject({ n: 0, mean: null })
  })

  it('computes the exact one-sided McNemar tail', () => {
    // P(X >= 8 | n = 9, p = 1/2) = (C(9,8) + C(9,9)) / 2^9
    expect(exactMcNemarOneSided(8, 1)).toBeCloseTo(10 / 512, 8)
    expect(exactMcNemarOneSided(0, 0)).toBe(1)
    expect(exactMcNemarOneSided(0, 5)).toBe(1)
  })

  it('reports the geometric-mean cost ratio and drops tasks without a positive cost', () => {
    const ratio = geometricMeanRatioInterval([
      { baseline: 1, candidate: 0.5 },
      { baseline: 2, candidate: 1 },
      { baseline: 0, candidate: 1 }
    ])
    expect(ratio).toMatchObject({ tasks: 2, geometricMean: 0.5, ciLower: 0.5, ciUpper: 0.5 })
    expect(geometricMeanRatioInterval([{ baseline: null, candidate: 1 }])).toBeNull()
  })
})

describe('paired task-clustered arm comparison', () => {
  it('declares superiority only when the Pass@1 difference CI clears zero', () => {
    const tasks = Array.from({ length: 12 }, (_, index) => `T${index}`)
    const baseline = tasks.map((id, index) => entry(id, 'C', index % 3 === 0 ? 1 : 0, 1))
    const candidate = tasks.map((id, index) => entry(id, 'U', index % 4 === 0 ? 2 : 3, 1))
    const row = comparePairedArms(byTask(baseline), byTask(candidate), wilson95)
    expect(row.pairedTasks).toBe(12)
    expect(row.passAt1Diff.ciLower).toBeGreaterThan(0)
    expect(row.meetsImprovementCriteria).toBe(true)
    expect(row.decisionBasis).toBe('pass-at-1-superiority')
    expect(row.mcnemar.candidateOnly).toBeGreaterThan(row.mcnemar.baselineOnly)
  })

  it('accepts a non-inferior arm only when the cost ratio upper bound is below 0.90', () => {
    const tasks = Array.from({ length: 10 }, (_, index) => `T${index}`)
    const baseline = tasks.map((id) => entry(id, 'C', 2, 1))
    const cheap = tasks.map((id, index) => entry(id, 'U', 2, index % 2 === 0 ? 0.7 : 0.75))
    const slightlyCheaper = tasks.map((id, index) =>
      entry(id, 'U', 2, index % 2 === 0 ? 0.8 : 1.05)
    )
    const cheapRow = comparePairedArms(byTask(baseline), byTask(cheap), wilson95)
    expect(cheapRow.nonInferior).toBe(true)
    expect(cheapRow.costRatio.ciUpper).toBeLessThan(0.9)
    expect(cheapRow.decisionBasis).toBe('non-inferior-and-cheaper')
    const borderline = comparePairedArms(byTask(baseline), byTask(slightlyCheaper), wilson95)
    expect(borderline.costRatio.ciUpper).toBeGreaterThanOrEqual(0.9)
    expect(borderline.meetsImprovementCriteria).toBe(false)
  })

  it('prefers C as the default baseline and pairs only shared tasks', () => {
    const rows = computePairwiseComparisons(
      [entry('T1', 'C', 1, 1), entry('T1', 'U', 3, 1), entry('T2', 'U', 3, 1)],
      wilson95
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ baselineArm: 'C', candidateArm: 'U', pairedTasks: 1 })
  })
})

describe('validity gates', () => {
  const tasks = Array.from({ length: 8 }, (_, index) => `T${index}`)
  const uArm = tasks.map((id, index) => entry(id, 'U', index % 2 === 0 ? 3 : 1, 1))
  const harmfulH = tasks.map((id, index) =>
    entry(id, 'H', index % 2 === 0 ? 1 : 0, 1.6 + index * 0.01)
  )
  const harmlessH = tasks.map((id, index) => entry(id, 'H', index % 2 === 0 ? 3 : 1, 1))

  it('V1 passes when H loses to U, fails when it does not, and skips without H', () => {
    expect(evaluatePositiveControl([...uArm, ...harmfulH], wilson95).status).toBe('passed')
    const failed = evaluatePositiveControl([...uArm, ...harmlessH], wilson95)
    expect(failed.status).toBe('failed')
    expect(failed.reason).toMatch(/did not lose/)
    expect(evaluatePositiveControl(uArm, wilson95).status).toBe('skipped')
    // Legacy ids resolve through aliases: hobbled-control is H, frontier-native is U.
    const legacy = [
      ...uArm.map((item) => ({ ...item, arm: 'frontier-native' })),
      ...harmlessH.map((item) => ({ ...item, arm: 'hobbled-control' }))
    ]
    expect(evaluatePositiveControl(legacy, wilson95).status).toBe('failed')
    expect(evaluatePositiveControl(harmfulH, wilson95).status).toBe('failed')
  })

  // An unpriced model (prices.jsonc null): every trial carries tokens and unreportedPricing, no USD.
  function unpricedEntry(taskId, arm, passes, tokensPerTrial, k = 3) {
    const base = entry(taskId, arm, passes, null, k)
    return {
      ...base,
      trials: base.trials.map((trial, index) => ({
        ...trial,
        usd: null,
        unreportedPricing: true,
        tokens: {
          input: Math.round(tokensPerTrial * 0.1) + index,
          output: Math.round(tokensPerTrial * 0.02),
          cachedInput: Math.round(tokensPerTrial * 0.88),
          cacheWrite: 0
        }
      }))
    }
  }

  it('V1 falls back to tokens/attempt only for explicitly unpriced arms, never fabricating USD', () => {
    // Mirrors the mid-tier run: H and U tie on Pass@1 within noise, H spends ~1.78x tokens/attempt.
    const unpricedU = tasks.map((id, index) =>
      unpricedEntry(id, 'U', index % 2 === 0 ? 3 : 1, 400_000 + index * 9_000)
    )
    const tokenHeavyH = tasks.map((id, index) =>
      unpricedEntry(
        id,
        'H',
        index % 2 === 0 ? 3 : 1,
        (400_000 + index * 9_000) * (1.7 + (index % 3) * 0.08)
      )
    )
    const passed = evaluatePositiveControl([...unpricedU, ...tokenHeavyH], wilson95)
    expect(passed.status).toBe('passed')
    expect(passed.comparisons[0]).toMatchObject({
      costRatio: null,
      pricingUnreported: true,
      shownHarm: true,
      harmBasis: 'tokens-per-attempt'
    })
    expect(passed.comparisons[0].tokenRatio.ciLower).toBeGreaterThan(1)
    expect(passed.comparisons[0].tokenRatio.geometricMean).toBeCloseTo(1.78, 1)

    // A no-harm control on the same unpriced model (same tokens, same Pass@1) still fails V1.
    const sameH = unpricedU.map((item) => ({ ...item, arm: 'H' }))
    const noHarm = evaluatePositiveControl([...unpricedU, ...sameH], wilson95)
    expect(noHarm.status).toBe('failed')
    expect(noHarm.reason).toMatch(/pricing is unreported and the tokens\/attempt ratio/)
    expect(noHarm.comparisons[0]).toMatchObject({ shownHarm: false, harmBasis: 'none' })

    // Missing USD that is not marked unpriced never takes the token fallback.
    const strip = (item) => ({
      ...item,
      trials: item.trials.map(({ unreportedPricing: _unpriced, ...trial }) => trial)
    })
    const unmarked = evaluatePositiveControl(
      [...unpricedU.map(strip), ...tokenHeavyH.map(strip)],
      wilson95
    )
    expect(unmarked.status).toBe('failed')
    expect(unmarked.comparisons[0]).not.toHaveProperty('tokenRatio')

    // A priced run keeps the USD ratio: priced H with equal cost but heavy tokens is no harm.
    const pricedHeavyH = tokenHeavyH.map((item) => ({
      ...item,
      trials: item.trials.map((trial) => ({ ...trial, usd: 1, unreportedPricing: false }))
    }))
    const pricedU = unpricedU.map((item) => ({
      ...item,
      trials: item.trials.map((trial) => ({ ...trial, usd: 1, unreportedPricing: false }))
    }))
    const priced = evaluatePositiveControl([...pricedU, ...pricedHeavyH], wilson95)
    expect(priced.status).toBe('failed')
    expect(priced.comparisons[0].costRatio).not.toBeNull()
    expect(priced.comparisons[0]).not.toHaveProperty('tokenRatio')
  })

  it('V2 requires a recorded golden check at a base ref', () => {
    expect(evaluateGoldenEndStates(null).status).toBe('not-run')
    expect(
      evaluateGoldenEndStates({ baseRef: 'abc1234', tasksChecked: 4, misclassified: [] }).status
    ).toBe('passed')
    expect(
      evaluateGoldenEndStates({ baseRef: 'abc1234', tasksChecked: 4, misclassified: ['B2-1.1'] })
        .status
    ).toBe('failed')
  })

  it('V3 needs at least half of the tasks to discriminate', () => {
    const floorHeavy = [
      entry('A', 'U', 0, 1),
      entry('A', 'C', 0, 1),
      entry('B', 'U', 3, 1),
      entry('B', 'C', 3, 1),
      entry('C', 'U', 1, 1),
      entry('C', 'C', 0, 1)
    ]
    const result = evaluateDiscriminatingTasks(floorHeavy)
    expect(result).toMatchObject({
      tasks: 3,
      floor: 1,
      ceiling: 1,
      discriminating: 1,
      status: 'failed'
    })
    expect(evaluateDiscriminatingTasks(uArm).status).toBe('passed')
  })

  it('V4 rejects label hashes and missing pins', () => {
    const pins = {
      benchSha: 'abc1234',
      harnessSha: 'def5678',
      priceTableSha: SHA64,
      fixtureSha: SHA64
    }
    expect(evaluateProvenancePins({ ...pins, results: uArm }).status).toBe('passed')
    const missing = evaluateProvenancePins({
      ...pins,
      fixtureSha: null,
      results: [{ ...uArm[0], verifierSha: 'label' }]
    })
    expect(missing.status).toBe('failed')
    expect(missing.missing).toEqual(['verifierSha', 'fixtureSha'])
  })

  it('marks a run valid only when every gate passes', () => {
    const base = {
      results: [...uArm, ...harmfulH],
      wilsonFn: wilson95,
      benchSha: 'abc1234',
      harnessSha: 'def5678',
      priceTableSha: SHA64,
      fixtureSha: SHA64
    }
    expect(evaluateValidityGates(base).valid).toBe(false)
    const valid = evaluateValidityGates({
      ...base,
      goldenCheck: { baseRef: 'abc1234', tasksChecked: 8, misclassified: [] }
    })
    expect(valid.valid).toBe(true)
    expect(Object.keys(valid.gates)).toEqual(['V1', 'V2', 'V3', 'V4'])
  })
})

describe('cluster power simulation', () => {
  it('calibrates logit means to the requested population pass rate', () => {
    for (const sigma of [1, 2]) {
      expect(populationPassRate(calibrateLogitMean(0.4, sigma), sigma)).toBeCloseTo(0.4, 6)
    }
  })

  it('is deterministic per seed and reproduces the pre-registered power and Type-I error', () => {
    const cell = {
      baselineRate: 0.4,
      candidateRate: 0.6,
      tasks: 24,
      replicates: 1500,
      seed: 'unit'
    }
    expect(simulateClusterPower({ ...cell, sigma: 1 })).toEqual(
      simulateClusterPower({ ...cell, sigma: 1 })
    )

    // Pre-registered table at 24 tasks, 3,000 replicates; tolerance covers Monte Carlo error.
    const expected = { 1: { paired: 0.73, typeOne: 0.029 }, 2: { paired: 0.84, typeOne: 0.019 } }
    for (const sigma of [1, 2]) {
      const power = simulateClusterPower({
        ...cell,
        sigma,
        replicates: 3000,
        seed: 'cluster-power'
      })
      expect(Math.abs(power.pairedPower - expected[sigma].paired)).toBeLessThan(0.03)
      expect(power.pairedPower).toBeGreaterThan(power.mcnemarPower)
      expect(power.wilsonPower).toBeLessThan(0.1)
      const nullRun = simulateClusterPower({
        ...cell,
        candidateRate: 0.4,
        sigma,
        replicates: 3000,
        seed: 'cluster-power'
      })
      expect(nullRun.pairedPower).toBeLessThanOrEqual(0.035)
      expect(Math.abs(nullRun.pairedPower - expected[sigma].typeOne)).toBeLessThan(0.015)
      expect(nullRun.mcnemarPower).toBeLessThanOrEqual(0.01)
    }
  })
})
