import os from 'node:os'
import { buildScorecardArmEntry } from './arms.mjs'
import { countHumanInterventions, normalizeDispatchUsage } from './dispatch-usage.mjs'
import { computePairwiseComparisons } from './pairwise-comparison.mjs'
import { isUnpricedModel, priceTrial } from './pricing.mjs'
import { computeTrialTypedMetrics, summarizeTypedMetrics } from './typed-metrics.mjs'
import { evaluateValidityGates } from './validity-gates.mjs'

export { computeTokenUsd, loadPriceTable } from './pricing.mjs'
export { renderScorecardMarkdown } from './scorecard-markdown.mjs'

const SCORECARD_SCHEMA_VERSION = 1
const SHA_HEX_PATTERN = /^(?:[0-9a-f]{7,64})$/
const VERIFIER_SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const ISO_DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/

/**
 * Compute the 95% Wilson score confidence interval in whole percent [lo, hi].
 * Matches Knotport's existing eval report implementation (z = 1.96).
 */
export function wilson95(passed, total) {
  if (!Number.isFinite(total) || total <= 0) {
    return [0, 100]
  }
  const boundedPassed = Math.min(Math.max(passed, 0), total)
  const z = 1.96
  const z2 = z * z
  const p = boundedPassed / total
  const center = p + z2 / (2 * total)
  const margin = z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))
  const scale = 1 + z2 / total
  return [
    Math.max(0, Math.round((100 * (center - margin)) / scale)),
    Math.min(100, Math.round((100 * (center + margin)) / scale))
  ]
}

/**
 * True when at least k trials exist and all first k trials passed.
 */
export function computePassPowK(trials, k = 3) {
  if (!Array.isArray(trials) || trials.length < k || k < 1) {
    return false
  }
  return trials.slice(0, k).every((trial) => trial.pass === true)
}

/**
 * Mean trial pass rate in [0, 1].
 */
export function computePassAt1(trials) {
  if (!Array.isArray(trials) || trials.length === 0) {
    return 0
  }
  const passed = trials.filter((trial) => trial.pass === true).length
  return Number((passed / trials.length).toFixed(4))
}

/**
 * Deterministic nearest-rank percentile for non-empty numeric arrays.
 */
export function computePercentile(values, fraction) {
  const numeric = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  if (numeric.length === 0) {
    return null
  }
  const sorted = numeric.toSorted((left, right) => left - right)
  const rank = Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))
  return Number(sorted[rank].toFixed(2))
}

/**
 * Trial USD: list price from provider usage when tokens were reported; an upstream-supplied USD
 * only when no tokens were; and an explicit null flagged as unreported pricing when the model
 * has no published price. Returns null when nothing about cost is known.
 */
function priceRecord(record, tokens, modelId, priceTable) {
  const explicitUsd = record.metrics?.usd ?? record.usd
  if (isUnpricedModel(modelId, priceTable)) {
    return { usd: null, unreportedPricing: true }
  }
  if (tokens && priceTable) {
    return priceTrial({ tokens, modelId, priceTable, reportedUsd: explicitUsd ?? null })
  }
  return typeof explicitUsd === 'number' && Number.isFinite(explicitUsd)
    ? { usd: explicitUsd, unreportedPricing: false }
    : null
}

function inferTrackFromTaskId(taskId) {
  const match = /^(C[1-5]|A|B|D)(?:[0-9]|\.)/.exec(taskId ?? '')
  return match ? match[1] : null
}

function summarizeBucket(resultEntries) {
  const tasks = resultEntries.length
  const allTrials = resultEntries.flatMap((entry) => entry.trials)
  const trials = allTrials.length
  const passedTrials = allTrials.filter((trial) => trial.pass === true).length
  const passPow3Count = resultEntries.filter((entry) => entry.passPow3 === true).length
  const passPow3Rate = tasks === 0 ? 0 : Number((passPow3Count / tasks).toFixed(4))
  const passAt1 = trials === 0 ? 0 : Number((passedTrials / trials).toFixed(4))

  let totalTokens = 0
  let tokenTrialCount = 0
  let totalReportedInput = 0
  let totalReportedCachedInput = 0
  let cacheReportedTrialCount = 0
  let totalUsd = 0
  let usdTrialCount = 0
  let totalHumanTurns = 0
  let humanTurnTrialCount = 0
  const wallClocks = []

  for (const trial of allTrials) {
    if (trial.tokens) {
      tokenTrialCount += 1
      totalTokens +=
        (trial.tokens.input ?? 0) +
        (trial.tokens.output ?? 0) +
        (trial.tokens.cachedInput ?? 0) +
        (trial.tokens.cacheWrite ?? 0)
      const unreported = new Set(trial.unreportedFields ?? [])
      if (!unreported.has('cached') && !unreported.has('input')) {
        cacheReportedTrialCount += 1
        totalReportedInput += trial.tokens.input ?? 0
        totalReportedCachedInput += trial.tokens.cachedInput ?? 0
      }
    }
    if (typeof trial.usd === 'number' && Number.isFinite(trial.usd)) {
      usdTrialCount += 1
      totalUsd += trial.usd
    }
    if (typeof trial.wallClockMs === 'number' && Number.isFinite(trial.wallClockMs)) {
      wallClocks.push(trial.wallClockMs)
    }
    if (typeof trial.humanTurns === 'number' && Number.isFinite(trial.humanTurns)) {
      humanTurnTrialCount += 1
      totalHumanTurns += trial.humanTurns
    }
  }

  const inputDenominator = totalReportedInput + totalReportedCachedInput
  const unpricedTrials = allTrials.filter((trial) => trial.unreportedPricing === true).length
  const typedMetrics = summarizeTypedMetrics(allTrials)
  return {
    tasks,
    trials,
    passedTrials,
    passPow3Count,
    passPow3Rate,
    passAt1,
    wilson95: wilson95(passedTrials, trials),
    passPow3Wilson95: wilson95(passPow3Count, tasks),
    tokensPerResolved:
      tokenTrialCount > 0 && passedTrials > 0 ? Math.round(totalTokens / passedTrials) : null,
    usdPerResolved:
      usdTrialCount > 0 && passedTrials > 0 ? Number((totalUsd / passedTrials).toFixed(6)) : null,
    usdPerAttempt: usdTrialCount > 0 ? Number((totalUsd / usdTrialCount).toFixed(6)) : null,
    ...(unpricedTrials > 0 ? { unreportedPricing: true, unpricedTrials } : {}),
    ...(typedMetrics.trialsWithEvents > 0 ? { typedMetrics } : {}),
    cacheHitRate:
      cacheReportedTrialCount > 0 && inputDenominator > 0
        ? Number((totalReportedCachedInput / inputDenominator).toFixed(4))
        : null,
    wallClockP50Ms: computePercentile(wallClocks, 0.5),
    wallClockP95Ms: computePercentile(wallClocks, 0.95),
    meanHumanTurns:
      humanTurnTrialCount > 0 ? Number((totalHumanTurns / humanTurnTrialCount).toFixed(2)) : null
  }
}

/**
 * Identify any missing provenance pins or contamination flags that render a
 * scorecard unpublishable.
 */
export function detectUnpublishableReasons({
  benchSha,
  harnessSha,
  priceTableDate,
  arms,
  results,
  verifierShaSet,
  stubRun = false
}) {
  const reasons = []
  if (stubRun) {
    reasons.push('Dry-run executed with --stub agent')
  }
  if (!benchSha || !SHA_HEX_PATTERN.test(benchSha)) {
    reasons.push('Missing or invalid benchSha pin')
  }
  if (!harnessSha || !SHA_HEX_PATTERN.test(harnessSha)) {
    reasons.push('Missing or invalid harnessSha pin')
  }
  if (!priceTableDate || !ISO_DATE_PATTERN.test(priceTableDate)) {
    reasons.push('Missing or invalid priceTableDate pin')
  }
  if (!Array.isArray(arms) || arms.length === 0) {
    reasons.push('No harness arms recorded')
  } else {
    for (const arm of arms) {
      if (!arm.model) {
        reasons.push(`Arm "${arm.id}" is missing a pinned model id`)
      }
      if (!arm.agent) {
        reasons.push(`Arm "${arm.id}" is missing a pinned agent backend`)
      }
      if (!arm.agentVersion) {
        reasons.push(`Arm "${arm.id}" is missing a pinned agentVersion`)
      }
    }
  }
  if (Array.isArray(results) && results.length > 0) {
    if (!Array.isArray(verifierShaSet) || verifierShaSet.length === 0) {
      reasons.push('Results are present without pinned verifierShaSet entries')
    }
    for (const result of results) {
      if (!result.verifierSha || !VERIFIER_SHA_PATTERN.test(result.verifierSha)) {
        reasons.push(`Result "${result.taskId}" (${result.arm}) is missing a valid verifierSha`)
      }
      if (result.trials.some((trial) => trial.canaryDetected === true)) {
        reasons.push(`Contamination canary detected in "${result.taskId}" (${result.arm})`)
      }
    }
  }
  return reasons
}

export function detectHostSummary() {
  return {
    os: `${os.platform()}-${os.release()}`,
    arch: os.arch(),
    nodeVersion: process.version,
    cpuThreads: Math.max(1, os.availableParallelism()),
    memoryMiB: Math.max(1, Math.round(os.totalmem() / (1024 * 1024)))
  }
}

/**
 * Aggregate trial verdict records into a schema-valid KP-Bench scorecard.
 */
export function aggregateScorecard({
  benchSha = null,
  harnessSha = null,
  priceTable = null,
  priceTableDate = null,
  priceTableSha = null,
  fixtureSha = null,
  run = {},
  arms = [],
  verdicts = [],
  notes = [],
  goldenCheck = null,
  requireValidityGates = false
} = {}) {
  const k = run.k ?? 3
  const effectivePriceDate = priceTableDate ?? priceTable?.effectiveDate ?? null
  const effectivePriceSha = priceTableSha ?? priceTable?.priceTableSha ?? null
  const normalizedArms = arms.map((arm) => buildScorecardArmEntry(arm))
  const armById = new Map(normalizedArms.map((arm) => [arm.id, arm]))
  const grouped = new Map()
  const verifierShas = new Set()

  for (const record of verdicts) {
    const taskId = record.taskId
    const armId = record.arm ?? 'frontier-native'
    const key = `${taskId}\0${armId}`
    if (!grouped.has(key)) {
      grouped.set(key, {
        taskId,
        track: record.track ?? inferTrackFromTaskId(taskId),
        arm: armId,
        model: record.model ?? armById.get(armId)?.model ?? null,
        verifierSha: record.verifierSha,
        trials: []
      })
    }
    const group = grouped.get(key)
    if (record.verifierSha && VERIFIER_SHA_PATTERN.test(record.verifierSha)) {
      verifierShas.add(record.verifierSha)
      group.verifierSha ??= record.verifierSha
    }

    const normalizedUsage = record.usage ? normalizeDispatchUsage(record.usage) : null
    const tokens = record.metrics?.tokens ?? record.tokens ?? normalizedUsage?.tokens ?? null
    const unreportedFields =
      record.unreportedFields ??
      record.metrics?.unreportedFields ??
      normalizedUsage?.unreportedFields ??
      []
    const trial = {
      pass: Boolean(record.pass)
    }
    if (tokens) {
      trial.tokens = tokens
    }
    if (unreportedFields.length > 0) {
      trial.unreportedFields = unreportedFields
    }
    const pricing = priceRecord(record, tokens, group.model, priceTable)
    if (pricing) {
      trial.usd = pricing.usd
      if (pricing.unreportedPricing) {
        trial.unreportedPricing = true
      }
    }
    if (Array.isArray(record.events)) {
      trial.typedMetrics = computeTrialTypedMetrics(record.events, {
        delegation: record.delegation ?? null
      })
    }
    const wallClockMs = record.metrics?.wallClockMs ?? record.durationMs
    if (typeof wallClockMs === 'number') {
      trial.wallClockMs = wallClockMs
    }
    const shape = record.metrics?.shape ?? record.shape
    const humanTurns =
      record.metrics?.humanTurns ??
      record.humanTurns ??
      (shape?.mail ? countHumanInterventions(shape.mail, record.needsYouCount ?? 0) : undefined)
    if (typeof humanTurns === 'number') {
      trial.humanTurns = humanTurns
    }
    if (typeof record.retries === 'number') {
      trial.retries = record.retries
    }
    if (typeof record.escalations === 'number') {
      trial.escalations = record.escalations
    }
    if (record.canaryDetected === true) {
      trial.canaryDetected = true
    }
    if (shape) {
      trial.shape = shape
    }
    group.trials.push(trial)
  }

  const results = [...grouped.values()]
    .toSorted((left, right) =>
      left.taskId === right.taskId
        ? left.arm.localeCompare(right.arm)
        : left.taskId.localeCompare(right.taskId)
    )
    .map((group) => {
      const passed = group.trials.filter((trial) => trial.pass === true).length
      const entry = {
        taskId: group.taskId,
        arm: group.arm,
        trials: group.trials,
        passPow3: computePassPowK(group.trials, k),
        passAt1: computePassAt1(group.trials),
        wilson95: wilson95(passed, group.trials.length)
      }
      if (group.track) {
        entry.track = group.track
      }
      if (group.model !== undefined) {
        entry.model = group.model
      }
      if (group.verifierSha) {
        entry.verifierSha = group.verifierSha
      }
      return entry
    })

  const byArmEntries = new Map()
  const byTrackEntries = new Map()
  for (const entry of results) {
    const armList = byArmEntries.get(entry.arm) ?? []
    armList.push(entry)
    byArmEntries.set(entry.arm, armList)

    if (entry.track) {
      const trackList = byTrackEntries.get(entry.track) ?? []
      trackList.push(entry)
      byTrackEntries.set(entry.track, trackList)
    }
  }

  const verifierShaSet = [...verifierShas].toSorted()
  const pairwise = computePairwiseComparisons(results, wilson95)
  const unpublishableReasons = detectUnpublishableReasons({
    benchSha,
    harnessSha,
    priceTableDate: effectivePriceDate,
    arms: normalizedArms,
    results,
    verifierShaSet,
    stubRun: Boolean(run.stubRun)
  })
  const validity =
    results.length > 0
      ? evaluateValidityGates({
          results,
          wilsonFn: wilson95,
          benchSha,
          harnessSha,
          priceTableSha: effectivePriceSha,
          fixtureSha,
          goldenCheck
        })
      : null
  if (requireValidityGates) {
    if (!validity) {
      unpublishableReasons.push('Validity gates required but the run has no results')
    } else {
      for (const [gate, result] of Object.entries(validity.gates)) {
        if (result.status !== 'passed' && result.status !== 'skipped') {
          unpublishableReasons.push(`Validity gate ${gate} ${result.status}: ${result.reason}`)
        }
      }
    }
  }

  return {
    schemaVersion: SCORECARD_SCHEMA_VERSION,
    benchSha,
    harnessSha,
    verifierShaSet,
    priceTableDate: effectivePriceDate,
    priceTableSha: effectivePriceSha,
    ...(fixtureSha ? { fixtureSha } : {}),
    unpublishable: unpublishableReasons.length > 0,
    unpublishableReasons,
    run: {
      startedAt: run.startedAt ?? new Date().toISOString(),
      finishedAt: run.finishedAt ?? null,
      host: run.host ?? detectHostSummary(),
      k,
      ...(run.seed ? { seed: run.seed } : {}),
      ...(run.stubRun ? { stubRun: true } : {})
    },
    arms: normalizedArms,
    results,
    aggregates: {
      byArm: Object.fromEntries(
        [...byArmEntries.entries()]
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([armId, entries]) => [armId, summarizeBucket(entries)])
      ),
      byTrack: Object.fromEntries(
        [...byTrackEntries.entries()]
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([track, entries]) => [track, summarizeBucket(entries)])
      ),
      ...(pairwise.length > 0 ? { pairwise } : {})
    },
    ...(validity ? { validity } : {}),
    notes: [...notes]
  }
}

/**
 * Create a schema-valid empty scorecard for smoke testing or initialization.
 */
export function createEmptyScorecard(options = {}) {
  return aggregateScorecard({
    benchSha: options.benchSha ?? null,
    harnessSha: options.harnessSha ?? null,
    priceTableDate: options.priceTableDate ?? null,
    priceTableSha: options.priceTableSha ?? null,
    run: {
      startedAt: options.startedAt ?? new Date().toISOString(),
      finishedAt: options.finishedAt ?? null,
      host: options.host ?? detectHostSummary(),
      k: options.k ?? 3,
      ...(options.seed ? { seed: options.seed } : {})
    },
    arms: options.arms ?? [],
    verdicts: [],
    notes: options.notes ?? ['Empty scorecard generated by kp-bench skeleton runner.']
  })
}
