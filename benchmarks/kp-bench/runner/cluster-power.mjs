/**
 * Seeded power and Type-I error simulation for the paired, task-clustered arm comparison.
 *
 * Model: each task has a latent difficulty on the logit scale, normal with between-task sd sigma.
 * Both arms share the task's difficulty; the candidate adds a constant logit shift. Each arm runs
 * k Bernoulli trials per task. Logit means are calibrated so the population-average pass rates
 * equal the requested baseline and candidate Pass@1.
 *
 * Usage: node runner/cluster-power.mjs [--replicates 3000] [--seed power-v1]
 */

import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createSeededRng } from '../fixtures/generate.mjs'
import { exactMcNemarOneSided, pairedMeanInterval } from './paired-statistics.mjs'
import { wilson95 } from './scorecard.mjs'

const GRID_STEPS = 2001
const GRID_HALF_WIDTH = 8

function expit(value) {
  return 1 / (1 + Math.exp(-value))
}

/** Population-average pass rate for logit mean `mu` and between-task sd `sigma`. */
export function populationPassRate(mu, sigma) {
  if (sigma === 0) {
    return expit(mu)
  }
  let weighted = 0
  let total = 0
  const step = (2 * GRID_HALF_WIDTH) / (GRID_STEPS - 1)
  for (let index = 0; index < GRID_STEPS; index += 1) {
    const z = -GRID_HALF_WIDTH + index * step
    const density = Math.exp(-0.5 * z * z)
    weighted += density * expit(mu + sigma * z)
    total += density
  }
  return weighted / total
}

/** Logit mean whose population-average pass rate equals `rate`. */
export function calibrateLogitMean(rate, sigma) {
  let low = -30
  let high = 30
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (low + high) / 2
    if (populationPassRate(middle, sigma) < rate) {
      low = middle
    } else {
      high = middle
    }
  }
  return (low + high) / 2
}

function normalDeviate(rng) {
  const u1 = Math.max(rng(), Number.MIN_VALUE)
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

function countPasses(rng, probability, k) {
  let passes = 0
  for (let trial = 0; trial < k; trial += 1) {
    passes += rng() < probability ? 1 : 0
  }
  return passes
}

/**
 * Simulate `replicates` paired runs and report how often each decision rule declares the
 * candidate better: the paired Pass@1 t test (95% CI lower bound above 0), exact McNemar on
 * Pass^k (one-sided p < alpha), and the legacy Wilson non-overlap gate on Pass^k.
 */
export function simulateClusterPower({
  baselineRate,
  candidateRate,
  tasks,
  sigma,
  k = 3,
  replicates = 3000,
  alpha = 0.025,
  seed = 'cluster-power'
}) {
  const rng = createSeededRng(`${seed}:${baselineRate}:${candidateRate}:${tasks}:${sigma}:${k}`)
  const baselineMu = calibrateLogitMean(baselineRate, sigma)
  const shift = calibrateLogitMean(candidateRate, sigma) - baselineMu
  let paired = 0
  let mcnemar = 0
  let wilson = 0
  for (let replicate = 0; replicate < replicates; replicate += 1) {
    const differences = []
    let candidateOnly = 0
    let baselineOnly = 0
    let baselineAll = 0
    let candidateAll = 0
    for (let task = 0; task < tasks; task += 1) {
      const difficulty = baselineMu + sigma * normalDeviate(rng)
      const basePasses = countPasses(rng, expit(difficulty), k)
      const candPasses = countPasses(rng, expit(difficulty + shift), k)
      differences.push((candPasses - basePasses) / k)
      const baseAll = basePasses === k
      const candAll = candPasses === k
      baselineAll += baseAll ? 1 : 0
      candidateAll += candAll ? 1 : 0
      candidateOnly += candAll && !baseAll ? 1 : 0
      baselineOnly += baseAll && !candAll ? 1 : 0
    }
    const interval = pairedMeanInterval(differences, { confidence: 1 - 2 * alpha })
    paired += interval.ciLower !== null && interval.ciLower > 0 ? 1 : 0
    mcnemar += exactMcNemarOneSided(candidateOnly, baselineOnly) < alpha ? 1 : 0
    wilson += wilson95(candidateAll, tasks)[0] > wilson95(baselineAll, tasks)[1] ? 1 : 0
  }
  const share = (count) => Number((count / replicates).toFixed(4))
  return {
    baselineRate,
    candidateRate,
    tasks,
    sigma,
    k,
    replicates,
    pairedPower: share(paired),
    mcnemarPower: share(mcnemar),
    wilsonPower: share(wilson)
  }
}

export const DEFAULT_POWER_GRID = Object.freeze([
  { baselineRate: 0.4, candidateRate: 0.4, tasks: 24 },
  { baselineRate: 0.4, candidateRate: 0.55, tasks: 24 },
  { baselineRate: 0.4, candidateRate: 0.6, tasks: 18 },
  { baselineRate: 0.4, candidateRate: 0.6, tasks: 24 },
  { baselineRate: 0.4, candidateRate: 0.6, tasks: 30 },
  { baselineRate: 0.4, candidateRate: 0.7, tasks: 24 }
])

export function main(argv = process.argv.slice(2)) {
  const flag = (name, fallback) => {
    const index = argv.indexOf(`--${name}`)
    return index === -1 ? fallback : argv[index + 1]
  }
  const replicates = Number(flag('replicates', '3000'))
  const seed = flag('seed', 'cluster-power')
  const lines = [
    '| Pass@1 baseline -> candidate | Tasks | sigma | Paired t | McNemar Pass^k | Wilson gate |',
    '| --- | ---: | ---: | ---: | ---: | ---: |'
  ]
  for (const cell of DEFAULT_POWER_GRID) {
    for (const sigma of [1, 2]) {
      const result = simulateClusterPower({ ...cell, sigma, replicates, seed })
      const pct = (value) => `${(value * 100).toFixed(1)}%`
      lines.push(
        `| ${cell.baselineRate} -> ${cell.candidateRate} | ${cell.tasks} | ${sigma} | ${pct(result.pairedPower)} | ${pct(result.mcnemarPower)} | ${pct(result.wilsonPower)} |`
      )
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
