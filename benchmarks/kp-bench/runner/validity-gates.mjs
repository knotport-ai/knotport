/**
 * Run validity gates for paired arm comparisons. A run whose gates fail is void: its pairwise
 * decisions are not evidence.
 *
 *   V1 positive control  H (every planted anti-pattern) must lose to U: the H/U cost ratio CI sits
 *                        above 1, or the Pass@1 difference CI sits below 0. When both arms' pricing
 *                        is explicitly unreported (an unpriced model, never a fabricated USD), the
 *                        H/U tokens-per-attempt ratio CI above 1 stands in for the cost ratio.
 *                        Skipped when no H arm ran.
 *   V2 golden end-states every task's golden pass and fail end-states classify correctly at the
 *                        run's base ref (checked by the caller, reported here).
 *   V3 discriminating    at least half of the tasks are neither floor (0% Pass@1 on every arm) nor
 *                        ceiling (100% on every arm).
 *   V4 provenance        benchSha, harnessSha, content-hash verifierShas, priceTableSha and
 *                        fixtureSha are all pinned.
 */

import { resolveBundleId } from './arms.mjs'
import { comparePairedArms, compareTokensPerAttempt } from './pairwise-comparison.mjs'

const SHA_PATTERN = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/
const SHA_PREFIX_PATTERN = /^[0-9a-f]{7,64}$/
export const MIN_DISCRIMINATING_SHARE = 0.5

function splitArm(label) {
  const at = label.indexOf('@')
  return at === -1 ? { arm: label, model: '' } : { arm: label.slice(0, at), model: label.slice(at) }
}

function byTaskFor(results, predicate) {
  return new Map(results.filter(predicate).map((entry) => [entry.taskId, entry]))
}

/** V1: for every model, H against U. */
export function evaluatePositiveControl(results, wilsonFn) {
  const groups = new Map()
  for (const entry of results) {
    const { arm, model } = splitArm(entry.arm)
    const bundle = resolveBundleId(arm)
    if (bundle === 'H' || bundle === 'U') {
      const group = groups.get(model) ?? { H: new Set(), U: new Set() }
      group[bundle].add(entry.arm)
      groups.set(model, group)
    }
  }
  const withControl = [...groups.entries()].filter(([, group]) => group.H.size > 0)
  if (withControl.length === 0) {
    return {
      status: 'skipped',
      reason: 'No positive-control arm (H) in this run.',
      comparisons: []
    }
  }
  const comparisons = []
  const failures = []
  for (const [model, group] of withControl.toSorted(([a], [b]) => a.localeCompare(b))) {
    const [controlArm] = [...group.H].toSorted()
    const [candidateArm] = [...group.U].toSorted()
    if (!candidateArm) {
      failures.push(
        `H ran without U${model ? ` for ${model.slice(1)}` : ''}; the control cannot be checked.`
      )
      continue
    }
    const candidateByTask = byTaskFor(results, (entry) => entry.arm === candidateArm)
    const controlByTask = byTaskFor(results, (entry) => entry.arm === controlArm)
    const row = comparePairedArms(candidateByTask, controlByTask, wilsonFn)
    const costHarm = row.costRatio?.ciLower != null && row.costRatio.ciLower > 1
    const passHarm = row.passAt1Diff.ciUpper !== null && row.passAt1Diff.ciUpper < 0
    // Tokens stand in for USD only when no priced pair exists because pricing is unreported.
    const tokens = row.costRatio ? null : compareTokensPerAttempt(candidateByTask, controlByTask)
    const tokenHarm =
      tokens?.pricingUnreported === true &&
      tokens.tokenRatio?.ciLower != null &&
      tokens.tokenRatio.ciLower > 1
    comparisons.push({
      baselineArm: candidateArm,
      controlArm,
      pairedTasks: row.pairedTasks,
      passAt1Diff: row.passAt1Diff,
      costRatio: row.costRatio,
      ...(tokens?.pricingUnreported
        ? { tokenRatio: tokens.tokenRatio, pricingUnreported: true }
        : {}),
      shownHarm: costHarm || tokenHarm || passHarm,
      harmBasis: costHarm
        ? 'usd-per-attempt'
        : tokenHarm
          ? 'tokens-per-attempt'
          : passHarm
            ? 'pass-at-1'
            : 'none'
    })
    if (!costHarm && !tokenHarm && !passHarm) {
      const costText = tokens?.pricingUnreported
        ? 'pricing is unreported and the tokens/attempt ratio CI lower bound is not above 1'
        : 'cost ratio CI lower bound is not above 1'
      failures.push(
        `${controlArm} did not lose to ${candidateArm}: ${costText} and the Pass@1 difference CI upper bound is not below 0.`
      )
    }
  }
  return failures.length === 0
    ? { status: 'passed', reason: 'The positive control lost to U.', comparisons }
    : { status: 'failed', reason: failures.join(' '), comparisons }
}

/** V2: reported by the caller after classifying every golden end-state at the base ref. */
export function evaluateGoldenEndStates(goldenCheck) {
  if (!goldenCheck) {
    return { status: 'not-run', reason: 'Golden end-states were not checked for this run.' }
  }
  const misclassified = goldenCheck.misclassified ?? []
  if (!goldenCheck.baseRef) {
    return { status: 'failed', reason: 'Golden end-state check did not record its base ref.' }
  }
  return misclassified.length === 0 && goldenCheck.tasksChecked > 0
    ? {
        status: 'passed',
        reason: `${goldenCheck.tasksChecked} task(s) classified their golden end-states correctly at ${goldenCheck.baseRef}.`
      }
    : {
        status: 'failed',
        reason:
          misclassified.length > 0
            ? `Golden end-states misclassified: ${misclassified.join(', ')}`
            : 'No task golden end-states were checked.'
      }
}

/** V3: share of tasks whose Pass@1 is neither 0 on every arm nor 1 on every arm. */
export function evaluateDiscriminatingTasks(results) {
  const byTask = new Map()
  for (const entry of results) {
    const list = byTask.get(entry.taskId) ?? []
    list.push(entry.passAt1)
    byTask.set(entry.taskId, list)
  }
  const tasks = byTask.size
  if (tasks === 0) {
    return { status: 'failed', reason: 'No task results.', tasks, discriminating: 0, share: 0 }
  }
  const floor = [...byTask.values()].filter((rates) => rates.every((rate) => rate === 0)).length
  const ceiling = [...byTask.values()].filter((rates) => rates.every((rate) => rate === 1)).length
  const discriminating = tasks - floor - ceiling
  const share = Number((discriminating / tasks).toFixed(4))
  return {
    status: share >= MIN_DISCRIMINATING_SHARE ? 'passed' : 'failed',
    reason: `${discriminating}/${tasks} task(s) discriminate (${floor} floor, ${ceiling} ceiling).`,
    tasks,
    discriminating,
    floor,
    ceiling,
    share
  }
}

/** V4: every provenance pin present and shaped like a content hash. */
export function evaluateProvenancePins({
  benchSha,
  harnessSha,
  results,
  priceTableSha,
  fixtureSha
}) {
  const missing = []
  if (!SHA_PREFIX_PATTERN.test(benchSha ?? '')) {
    missing.push('benchSha')
  }
  if (!SHA_PREFIX_PATTERN.test(harnessSha ?? '')) {
    missing.push('harnessSha')
  }
  const badVerifiers = results.filter((entry) => !SHA_PATTERN.test(entry.verifierSha ?? ''))
  if (results.length === 0 || badVerifiers.length > 0) {
    missing.push('verifierSha')
  }
  if (!/^[0-9a-f]{64}$/.test(priceTableSha ?? '')) {
    missing.push('priceTableSha')
  }
  if (!SHA_PATTERN.test(fixtureSha ?? '')) {
    missing.push('fixtureSha')
  }
  return missing.length === 0
    ? { status: 'passed', reason: 'All provenance pins are present.' }
    : { status: 'failed', reason: `Missing or invalid pins: ${missing.join(', ')}.`, missing }
}

/**
 * Evaluate all four gates. `valid` is true only when every gate passed (V1 may be skipped when no
 * positive control ran).
 */
export function evaluateValidityGates({
  results,
  wilsonFn,
  benchSha,
  harnessSha,
  priceTableSha,
  fixtureSha,
  goldenCheck = null
}) {
  const gates = {
    V1: evaluatePositiveControl(results, wilsonFn),
    V2: evaluateGoldenEndStates(goldenCheck),
    V3: evaluateDiscriminatingTasks(results),
    V4: evaluateProvenancePins({ benchSha, harnessSha, results, priceTableSha, fixtureSha })
  }
  const valid = Object.values(gates).every(
    (gate) => gate.status === 'passed' || gate.status === 'skipped'
  )
  return { valid, gates }
}
