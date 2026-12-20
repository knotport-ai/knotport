/**
 * Paired, task-clustered arm comparison for KP-Bench scorecards.
 *
 * The task is the cluster: every statistic pairs the two arms task by task.
 *   Primary: one-sided paired t test on per-task Pass@1 differences (alpha = 0.025, read off
 *            the 95% two-sided interval).
 *   Secondary: exact one-sided McNemar on task-level Pass^k; non-inferiority on Pass@1 with a
 *            -10 percentage point margin; geometric-mean ratio of per-task USD/attempt with a
 *            t interval on the log ratio ("cheaper" when the upper bound is below 0.90).
 *   Decision: the candidate beats the baseline when the Pass@1 difference interval sits above
 *            zero, or when it is non-inferior and cheaper.
 */

import {
  exactMcNemarOneSided,
  geometricMeanRatioInterval,
  pairedMeanInterval
} from './paired-statistics.mjs'

export const NON_INFERIORITY_MARGIN = -0.1
export const CHEAPER_RATIO_UPPER_BOUND = 0.9

function finiteUsd(trial) {
  return typeof trial?.usd === 'number' && Number.isFinite(trial.usd) ? trial.usd : null
}

function taskPassAt1(entry) {
  if (typeof entry.passAt1 === 'number' && Number.isFinite(entry.passAt1)) {
    return entry.passAt1
  }
  const trials = entry.trials ?? []
  return trials.length === 0
    ? 0
    : trials.filter((trial) => trial.pass === true).length / trials.length
}

/** Mean USD per attempt for one task entry; null when no trial carries a priced cost. */
export function taskUsdPerAttempt(entry) {
  const costs = (entry.trials ?? []).map(finiteUsd).filter((usd) => usd !== null)
  return costs.length === 0 ? null : costs.reduce((sum, usd) => sum + usd, 0) / costs.length
}

/** Every token a trial billed: fresh input, output, cached input and cache writes; null if none. */
function trialTokens(trial) {
  const tokens = trial?.tokens
  if (!tokens || typeof tokens !== 'object') {
    return null
  }
  const parts = [tokens.input, tokens.output, tokens.cachedInput, tokens.cacheWrite].filter(
    (value) => typeof value === 'number' && Number.isFinite(value)
  )
  return parts.length === 0 ? null : parts.reduce((sum, value) => sum + value, 0)
}

/** Mean tokens per attempt for one task entry; null when no trial reported tokens. */
export function taskTokensPerAttempt(entry) {
  const totals = (entry.trials ?? []).map(trialTokens).filter((total) => total !== null)
  return totals.length === 0 ? null : totals.reduce((sum, total) => sum + total, 0) / totals.length
}

/** Whether every trial without a USD cost is explicitly unpriced (a model with no list price). */
function explicitlyUnpriced(entries) {
  const unpriced = entries.flatMap((entry) =>
    (entry.trials ?? []).filter((trial) => finiteUsd(trial) === null)
  )
  return unpriced.length > 0 && unpriced.every((trial) => trial.unreportedPricing === true)
}

/**
 * Token cost of `candidateByTask` against `baselineByTask` over the tasks both ran: the
 * geometric-mean ratio of per-task tokens/attempt with a t interval on the log ratio, and whether
 * both arms' pricing is explicitly unreported, the only case where tokens stand in for USD.
 */
export function compareTokensPerAttempt(baselineByTask, candidateByTask) {
  const taskIds = [...baselineByTask.keys()].filter((id) => candidateByTask.has(id)).toSorted()
  const base = taskIds.map((id) => baselineByTask.get(id))
  const cand = taskIds.map((id) => candidateByTask.get(id))
  const tokenPairs = taskIds
    .map((_, index) => ({
      baseline: taskTokensPerAttempt(base[index]),
      candidate: taskTokensPerAttempt(cand[index])
    }))
    .filter((pair) => pair.baseline !== null && pair.candidate !== null)
  return {
    tokenRatio: geometricMeanRatioInterval(tokenPairs),
    pricingUnreported: explicitlyUnpriced(base) && explicitlyUnpriced(cand)
  }
}

function usdPerResolved(entries) {
  let totalUsd = 0
  let priced = 0
  let passed = 0
  for (const entry of entries) {
    for (const trial of entry.trials ?? []) {
      passed += trial.pass === true ? 1 : 0
      const usd = finiteUsd(trial)
      if (usd !== null) {
        priced += 1
        totalUsd += usd
      }
    }
  }
  return priced === 0 || passed === 0 ? null : Number((totalUsd / passed).toFixed(6))
}

function mean(values) {
  return values.length === 0
    ? 0
    : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
}

/**
 * Compare two arms over the tasks both ran. `baselineByTask` and `candidateByTask` map task id
 * to a scorecard result entry.
 */
export function comparePairedArms(baselineByTask, candidateByTask, wilsonFn) {
  const taskIds = [...baselineByTask.keys()].filter((id) => candidateByTask.has(id)).toSorted()
  const base = taskIds.map((id) => baselineByTask.get(id))
  const cand = taskIds.map((id) => candidateByTask.get(id))
  const pairedTasks = taskIds.length

  const basePassAt1 = base.map(taskPassAt1)
  const candPassAt1 = cand.map(taskPassAt1)
  const diff = pairedMeanInterval(candPassAt1.map((value, index) => value - basePassAt1[index]))

  const basePow = base.filter((entry) => entry.passPow3 === true).length
  const candPow = cand.filter((entry) => entry.passPow3 === true).length
  let candidateOnly = 0
  let baselineOnly = 0
  taskIds.forEach((_, index) => {
    const b = base[index].passPow3 === true
    const c = cand[index].passPow3 === true
    candidateOnly += c && !b ? 1 : 0
    baselineOnly += b && !c ? 1 : 0
  })

  const costPairs = taskIds
    .map((_, index) => ({
      baseline: taskUsdPerAttempt(base[index]),
      candidate: taskUsdPerAttempt(cand[index])
    }))
    .filter((pair) => pair.baseline !== null && pair.candidate !== null)
  const costRatio = geometricMeanRatioInterval(costPairs)

  const superior = diff.ciLower !== null && diff.ciLower > 0
  const nonInferior = diff.ciLower !== null && diff.ciLower > NON_INFERIORITY_MARGIN
  const cheaper = costRatio?.ciUpper != null && costRatio.ciUpper < CHEAPER_RATIO_UPPER_BOUND
  const baselineUsdPerResolved = usdPerResolved(base)
  const candidateUsdPerResolved = usdPerResolved(cand)
  const costDeltaPct =
    baselineUsdPerResolved > 0 && candidateUsdPerResolved !== null
      ? Number(
          (
            ((candidateUsdPerResolved - baselineUsdPerResolved) / baselineUsdPerResolved) *
            100
          ).toFixed(2)
        )
      : null

  return {
    pairedTasks,
    baselinePassAt1: mean(basePassAt1),
    candidatePassAt1: mean(candPassAt1),
    passAt1Diff: {
      estimate: diff.mean,
      ciLower: diff.ciLower,
      ciUpper: diff.ciUpper,
      pOneSided: diff.pOneSided
    },
    baselinePassPow3Rate: pairedTasks === 0 ? 0 : Number((basePow / pairedTasks).toFixed(4)),
    candidatePassPow3Rate: pairedTasks === 0 ? 0 : Number((candPow / pairedTasks).toFixed(4)),
    baselinePassPow3Wilson95: wilsonFn(basePow, pairedTasks),
    candidatePassPow3Wilson95: wilsonFn(candPow, pairedTasks),
    mcnemar: {
      candidateOnly,
      baselineOnly,
      pOneSided: exactMcNemarOneSided(candidateOnly, baselineOnly)
    },
    nonInferior,
    costRatio,
    cheaper,
    baselineUsdPerResolved,
    candidateUsdPerResolved,
    costDeltaPct,
    meetsImprovementCriteria: superior || (nonInferior && cheaper),
    decisionBasis: superior
      ? 'pass-at-1-superiority'
      : nonInferior && cheaper
        ? 'non-inferior-and-cheaper'
        : 'none'
  }
}

function indexByArmTask(results) {
  const byArm = new Map()
  for (const entry of results) {
    if (!byArm.has(entry.arm)) {
      byArm.set(entry.arm, new Map())
    }
    byArm.get(entry.arm).set(entry.taskId, entry)
  }
  return byArm
}

function pickBaseline(armIds, requested) {
  if (requested && armIds.includes(requested)) {
    return requested
  }
  const suffix = armIds[0].includes('@') ? armIds[0].slice(armIds[0].indexOf('@')) : ''
  const preferred = [`C${suffix}`, `full-current${suffix}`, 'C', 'full-current']
  return preferred.find((armId) => armIds.includes(armId)) ?? armIds[0]
}

function compareGroup(groupResults, wilsonFn, { baselineArm = null } = {}) {
  const armIds = [...new Set(groupResults.map((entry) => entry.arm))]
  if (armIds.length < 2) {
    return []
  }
  const baseline = pickBaseline(armIds, baselineArm)
  const byArm = indexByArmTask(groupResults)
  return armIds
    .filter((armId) => armId !== baseline)
    .map((candidateArm) => ({
      baselineArm: baseline,
      candidateArm,
      ...comparePairedArms(byArm.get(baseline), byArm.get(candidateArm), wilsonFn)
    }))
}

/**
 * Compare every arm against the baseline arm. With model-qualified `<arm>@<model>` labels from
 * several models, each candidate pairs strictly with its own model's baseline.
 */
export function computePairwiseComparisons(results, wilsonFn, { baselineArm = null } = {}) {
  const models = [...new Set(results.map((entry) => entry.model ?? ''))]
  if (models.length > 1 && results.some((entry) => entry.arm.includes('@'))) {
    return models.toSorted().flatMap((model) =>
      compareGroup(
        results.filter((entry) => (entry.model ?? '') === model),
        wilsonFn,
        { baselineArm }
      )
    )
  }
  return compareGroup(results, wilsonFn, { baselineArm })
}

function formatSigned(value, digits = 1, scale = 100) {
  if (value === null || value === undefined) {
    return 'n/a'
  }
  const scaled = value * scale
  return `${scaled > 0 ? '+' : ''}${scaled.toFixed(digits)}`
}

function formatDiff(diff) {
  if (diff.ciLower === null) {
    return `${formatSigned(diff.estimate)} pp (n/a)`
  }
  return `${formatSigned(diff.estimate)} pp [${formatSigned(diff.ciLower)}, ${formatSigned(diff.ciUpper)}]`
}

function formatRatio(ratio) {
  if (!ratio || ratio.geometricMean === null) {
    return 'n/a'
  }
  const bounds =
    ratio.ciLower === null ? 'n/a' : `[${ratio.ciLower.toFixed(3)}, ${ratio.ciUpper.toFixed(3)}]`
  return `${ratio.geometricMean.toFixed(3)} ${bounds}`
}

/** Markdown rows for pairwise arm comparisons. */
export function renderPairwiseMarkdown(comparisons) {
  if (!Array.isArray(comparisons) || comparisons.length === 0) {
    return []
  }
  const lines = [
    '',
    '## Pairwise Arm Comparison',
    '',
    'Paired by task. Beats baseline when the Pass@1 difference 95% CI is above 0, or when Pass@1 is non-inferior (-10 pp margin) and the USD/attempt ratio 95% CI upper bound is below 0.90. Pass^k with exact McNemar is reported for reliability, not used for the decision.',
    '',
    '| Baseline -> Candidate | Paired Tasks | Pass@1 Diff (95% CI) | Pass^k Base / Cand | McNemar p | Cost Ratio (95% CI) | Decision |',
    '| --- | ---: | --- | --- | ---: | --- | --- |'
  ]
  for (const row of comparisons) {
    const pass = `${(row.baselinePassPow3Rate * 100).toFixed(1)}% / ${(row.candidatePassPow3Rate * 100).toFixed(1)}%`
    const decision = row.meetsImprovementCriteria ? `YES (${row.decisionBasis})` : 'NO'
    lines.push(
      `| ${row.baselineArm} -> ${row.candidateArm} | ${row.pairedTasks} | ${formatDiff(row.passAt1Diff)} | ${pass} | ${row.mcnemar.pOneSided} | ${formatRatio(row.costRatio)} | ${decision} |`
    )
  }
  return lines
}
