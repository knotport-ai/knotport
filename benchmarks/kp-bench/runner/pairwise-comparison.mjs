/**
 * Pairwise arm comparison for Track B ablation scorecards.
 *
 * Improvement criteria:
 *   1. Non-overlapping Wilson 95% confidence interval improvement on Pass^k
 *      (candidate lower bound > baseline upper bound), OR
 *   2. > 20% USD-per-resolved cost reduction with Pass^k not lower than baseline.
 */

function computePairedUsdPerResolved(entries) {
  let totalUsd = 0
  let usdCount = 0
  let passedTrials = 0
  for (const entry of entries) {
    for (const trial of entry.trials) {
      if (trial.pass === true) {
        passedTrials += 1
      }
      if (typeof trial.usd === 'number' && Number.isFinite(trial.usd)) {
        usdCount += 1
        totalUsd += trial.usd
      }
    }
  }
  if (usdCount === 0 || passedTrials === 0) {
    return null
  }
  return Number((totalUsd / passedTrials).toFixed(6))
}

function computeGroupPairwiseComparisons(groupResults, wilsonFn, { baselineArm = null } = {}) {
  const armIds = [...new Set(groupResults.map((entry) => entry.arm))]
  if (armIds.length < 2) {
    return []
  }
  const suffix = armIds[0].includes('@') ? armIds[0].slice(armIds[0].indexOf('@')) : ''
  const defaultBaseline = `full-current${suffix}`
  const effectiveBaseline =
    baselineArm && armIds.includes(baselineArm)
      ? baselineArm
      : armIds.includes(defaultBaseline)
        ? defaultBaseline
        : armIds.includes('full-current')
          ? 'full-current'
          : armIds[0]

  const byArmTask = new Map()
  for (const entry of groupResults) {
    if (!byArmTask.has(entry.arm)) {
      byArmTask.set(entry.arm, new Map())
    }
    byArmTask.get(entry.arm).set(entry.taskId, entry)
  }

  const baseTasks = byArmTask.get(effectiveBaseline) ?? new Map()
  const comparisons = []

  for (const candidateArm of armIds) {
    if (candidateArm === effectiveBaseline) {
      continue
    }
    const candTasks = byArmTask.get(candidateArm) ?? new Map()
    const pairedTaskIds = [...baseTasks.keys()].filter((taskId) => candTasks.has(taskId)).toSorted()
    const pairedBase = pairedTaskIds.map((taskId) => baseTasks.get(taskId))
    const pairedCand = pairedTaskIds.map((taskId) => candTasks.get(taskId))
    const pairedTasks = pairedTaskIds.length

    const basePassPow3 = pairedBase.filter((entry) => entry.passPow3 === true).length
    const candPassPow3 = pairedCand.filter((entry) => entry.passPow3 === true).length
    const baselinePassPow3Rate =
      pairedTasks === 0 ? 0 : Number((basePassPow3 / pairedTasks).toFixed(4))
    const candidatePassPow3Rate =
      pairedTasks === 0 ? 0 : Number((candPassPow3 / pairedTasks).toFixed(4))
    const baselinePassPow3Wilson95 = wilsonFn(basePassPow3, pairedTasks)
    const candidatePassPow3Wilson95 = wilsonFn(candPassPow3, pairedTasks)

    const nonOverlappingPassPow3Improvement =
      pairedTasks > 0 && candidatePassPow3Wilson95[0] > baselinePassPow3Wilson95[1]

    const baselineUsdPerResolved = computePairedUsdPerResolved(pairedBase)
    const candidateUsdPerResolved = computePairedUsdPerResolved(pairedCand)
    const costDeltaPct =
      baselineUsdPerResolved !== null &&
      baselineUsdPerResolved > 0 &&
      candidateUsdPerResolved !== null
        ? Number(
            (
              ((candidateUsdPerResolved - baselineUsdPerResolved) / baselineUsdPerResolved) *
              100
            ).toFixed(2)
          )
        : null

    const costReductionOver20PctWithNonLowerPass =
      costDeltaPct !== null && costDeltaPct < -20 && candidatePassPow3Rate >= baselinePassPow3Rate

    comparisons.push({
      baselineArm: effectiveBaseline,
      candidateArm,
      pairedTasks,
      baselinePassPow3Rate,
      candidatePassPow3Rate,
      baselinePassPow3Wilson95,
      candidatePassPow3Wilson95,
      nonOverlappingPassPow3Improvement,
      baselineUsdPerResolved,
      candidateUsdPerResolved,
      costDeltaPct,
      costReductionOver20PctWithNonLowerPass,
      meetsImprovementCriteria:
        nonOverlappingPassPow3Improvement || costReductionOver20PctWithNonLowerPass
    })
  }

  return comparisons
}

/**
 * Compute paired comparisons between `baselineArm` and every other arm in `results`.
 * When multiple models are present (model-qualified `<arm>@<model>` labels), each
 * candidate arm is paired strictly against its own model's baseline.
 */
export function computePairwiseComparisons(results, wilsonFn, { baselineArm = null } = {}) {
  const models = [...new Set(results.map((entry) => entry.model ?? ''))]
  const hasModelSuffix = results.some((entry) => entry.arm.includes('@'))
  if (models.length > 1 && hasModelSuffix) {
    const comparisons = []
    for (const model of models.toSorted()) {
      const subset = results.filter((entry) => (entry.model ?? '') === model)
      comparisons.push(...computeGroupPairwiseComparisons(subset, wilsonFn, { baselineArm }))
    }
    return comparisons
  }
  return computeGroupPairwiseComparisons(results, wilsonFn, { baselineArm })
}

function formatPct(rate) {
  return `${(rate * 100).toFixed(1)}%`
}

function formatInterval(bounds) {
  return `[${bounds[0]}%, ${bounds[1]}%]`
}

/**
 * Render Markdown rows for pairwise arm comparisons.
 */
export function renderPairwiseMarkdown(comparisons) {
  if (!Array.isArray(comparisons) || comparisons.length === 0) {
    return []
  }
  const lines = [
    '',
    '## Pairwise Arm Comparison',
    '',
    'Improvement criteria: non-overlapping Wilson 95% CI gain on Pass^k, OR >20% USD/resolved reduction with Pass^k not lower.',
    '',
    '| Baseline -> Candidate | Paired Tasks | Base Pass^k (Wilson 95%) | Cand Pass^k (Wilson 95%) | Cost Delta % | Meets Criteria |',
    '| --- | ---: | --- | --- | ---: | --- |'
  ]
  for (const row of comparisons) {
    const costLabel =
      row.costDeltaPct === null
        ? 'n/a'
        : `${row.costDeltaPct > 0 ? '+' : ''}${row.costDeltaPct.toFixed(1)}%`
    lines.push(
      `| ${row.baselineArm} -> ${row.candidateArm} | ${row.pairedTasks} | ${formatPct(row.baselinePassPow3Rate)} ${formatInterval(row.baselinePassPow3Wilson95)} | ${formatPct(row.candidatePassPow3Rate)} ${formatInterval(row.candidatePassPow3Wilson95)} | ${costLabel} | ${row.meetsImprovementCriteria ? 'YES' : 'NO'} |`
    )
  }
  return lines
}
