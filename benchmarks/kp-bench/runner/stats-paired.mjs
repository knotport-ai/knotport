/**
 * Statistical primitives for KP-Bench Track M (Memory-Bench).
 *
 * Implements:
 * - Deterministic stratified paired bootstrap (B = 10,000, xoshiro128**)
 * - Exact two-sided McNemar test on binary paired outcomes
 * - Holm-Bonferroni step-down p-value adjustment
 * - Wilson 95% confidence intervals
 * - Linear-interpolated percentiles (p50 / p95)
 */

import { createXoshiro128StarStar } from './track-m-corpus.mjs'

const Z_95 = 1.959963984540054

/**
 * Compute linear-interpolated percentile `p` in [0, 100].
 */
export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) {
    return 0
  }
  const sorted = [...values].toSorted((a, b) => a - b)
  if (sorted.length === 1) {
    return sorted[0]
  }
  const clamped = Math.max(0, Math.min(100, p))
  const rank = (clamped / 100) * (sorted.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)
  const frac = rank - lo
  return sorted[lo] + frac * (sorted[hi] - sorted[lo])
}

/**
 * Wilson score 95% confidence interval for a binomial proportion.
 * Returns proportions in [0, 1] and rounded percentage bounds in [0, 100].
 */
export function wilson95(successes, total) {
  if (!Number.isFinite(total) || total <= 0) {
    return {
      proportion: 0,
      ci95: [0, 1],
      pct: [0, 100]
    }
  }
  const p = Math.max(0, Math.min(1, successes / total))
  const z2 = Z_95 * Z_95
  const denom = 1 + z2 / total
  const center = (p + z2 / (2 * total)) / denom
  const halfWidth = (Z_95 / denom) * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))
  const lo = Math.max(0, center - halfWidth)
  const hi = Math.min(1, center + halfWidth)
  return {
    proportion: Number(p.toFixed(6)),
    ci95: [Number(lo.toFixed(6)), Number(hi.toFixed(6))],
    pct: [Number((lo * 100).toFixed(2)), Number((hi * 100).toFixed(2))]
  }
}

/**
 * Deterministic paired bootstrap (optionally stratified by stratum key) for
 * `mean(candidate) - mean(baseline)` with 95% percentile CI.
 */
export function pairedBootstrapDelta(
  baselineValues,
  candidateValues,
  { iterations = 10_000, seed = 42, strata = null, alpha = 0.05 } = {}
) {
  if (!Array.isArray(baselineValues) || !Array.isArray(candidateValues)) {
    throw new TypeError('baselineValues and candidateValues must be arrays')
  }
  const n = baselineValues.length
  if (n !== candidateValues.length) {
    throw new Error(`Paired arrays must have equal length (${n} !== ${candidateValues.length})`)
  }
  if (n === 0) {
    return {
      n: 0,
      iterations,
      seed,
      meanBaseline: 0,
      meanCandidate: 0,
      delta: 0,
      se: 0,
      ci95: [0, 0]
    }
  }

  let sumBase = 0
  let sumCand = 0
  const diffs = new Float64Array(n)
  for (let i = 0; i < n; i += 1) {
    const b = Number(baselineValues[i])
    const c = Number(candidateValues[i])
    sumBase += b
    sumCand += c
    diffs[i] = c - b
  }
  const meanBaseline = sumBase / n
  const meanCandidate = sumCand / n
  const observedDelta = meanCandidate - meanBaseline

  // Group indices by stratum if provided
  let groups = null
  if (Array.isArray(strata) && strata.length === n) {
    const map = new Map()
    for (let i = 0; i < n; i += 1) {
      const key = String(strata[i])
      let arr = map.get(key)
      if (!arr) {
        arr = []
        map.set(key, arr)
      }
      arr.push(i)
    }
    groups = [...map.values()]
  }

  const rng = createXoshiro128StarStar(`bootstrap:${seed}:${n}:${iterations}`)
  const samples = new Float64Array(iterations)

  for (let b = 0; b < iterations; b += 1) {
    let sumDiff = 0
    if (groups) {
      for (const indices of groups) {
        const m = indices.length
        for (let j = 0; j < m; j += 1) {
          sumDiff += diffs[indices[rng.nextInt(m)]]
        }
      }
    } else {
      for (let i = 0; i < n; i += 1) {
        sumDiff += diffs[rng.nextInt(n)]
      }
    }
    samples[b] = sumDiff / n
  }

  const sorted = Array.from(samples).toSorted((a, b) => a - b)
  const loIdx = Math.max(0, Math.floor((alpha / 2) * iterations))
  const hiIdx = Math.min(iterations - 1, Math.floor((1 - alpha / 2) * iterations))

  let bootMean = 0
  for (let i = 0; i < iterations; i += 1) {
    bootMean += sorted[i]
  }
  bootMean /= iterations
  let variance = 0
  for (let i = 0; i < iterations; i += 1) {
    const d = sorted[i] - bootMean
    variance += d * d
  }
  const se = iterations > 1 ? Math.sqrt(variance / (iterations - 1)) : 0

  return {
    n,
    iterations,
    seed,
    meanBaseline: Number(meanBaseline.toFixed(6)),
    meanCandidate: Number(meanCandidate.toFixed(6)),
    delta: Number(observedDelta.toFixed(6)),
    se: Number(se.toFixed(6)),
    ci95: [Number(sorted[loIdx].toFixed(6)), Number(sorted[hiIdx].toFixed(6))]
  }
}

function logFactorialTable(maxN) {
  const table = new Float64Array(maxN + 1)
  for (let i = 2; i <= maxN; i += 1) {
    table[i] = table[i - 1] + Math.log(i)
  }
  return table
}

/**
 * Exact two-sided McNemar test on paired binary outcomes (`0/1` or `boolean`).
 * Uses exact binomial tail probabilities on discordant pairs `(n01, n10)`.
 */
export function exactMcNemarTest(baselinePass, candidatePass) {
  if (!Array.isArray(baselinePass) || !Array.isArray(candidatePass)) {
    throw new TypeError('baselinePass and candidatePass must be arrays')
  }
  const total = baselinePass.length
  if (total !== candidatePass.length) {
    throw new Error(`Paired arrays must have equal length (${total} !== ${candidatePass.length})`)
  }
  let n11 = 0
  let n10 = 0
  let n01 = 0
  let n00 = 0
  for (let i = 0; i < total; i += 1) {
    const b = Boolean(baselinePass[i])
    const c = Boolean(candidatePass[i])
    if (b && c) {
      n11 += 1
    } else if (b && !c) {
      n10 += 1
    } else if (!b && c) {
      n01 += 1
    } else {
      n00 += 1
    }
  }

  const discordant = n10 + n01
  if (discordant === 0) {
    return { total, n11, n10, n01, n00, discordant: 0, pValue: 1 }
  }

  const k = Math.min(n10, n01)
  const logFact = logFactorialTable(discordant)
  const logHalfN = discordant * Math.LN2
  let oneTail = 0
  for (let i = 0; i <= k; i += 1) {
    const logProb = logFact[discordant] - logFact[i] - logFact[discordant - i] - logHalfN
    oneTail += Math.exp(logProb)
  }
  const pValue = Math.min(1, 2 * oneTail)
  return {
    total,
    n11,
    n10,
    n01,
    n00,
    discordant,
    pValue: Number(pValue.toFixed(12))
  }
}

/**
 * Holm-Bonferroni step-down p-value adjustment preserving input index order.
 */
export function holmAdjust(pValues) {
  if (!Array.isArray(pValues)) {
    throw new TypeError('pValues must be an array')
  }
  const m = pValues.length
  if (m === 0) {
    return []
  }
  const indexed = pValues.map((p, index) => ({
    index,
    p: Math.max(0, Math.min(1, Number(p)))
  }))
  indexed.sort((a, b) => a.p - b.p)

  const adjusted = Array.from({ length: m })
  let runningMax = 0
  for (let rank = 0; rank < m; rank += 1) {
    const rawAdj = indexed[rank].p * (m - rank)
    runningMax = Math.min(1, Math.max(runningMax, rawAdj))
    adjusted[indexed[rank].index] = Number(runningMax.toFixed(12))
  }
  return adjusted
}
