#!/usr/bin/env node
import { statSync } from 'node:fs'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  CACHE_PATHS,
  buildVerdict,
  measureCacheDirectoryBytes,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D7-cache-disk-growth'
const DEFAULT_BUDGET_MIB = 512

/** Cache size in MiB of a workspace directory (scanned) or a measurement artifact (totalMiB). */
function measure(target) {
  if (statSync(target).isDirectory()) {
    return measureCacheDirectoryBytes(target, CACHE_PATHS).totalMiB
  }
  const artifact = readJsonArtifact(target)
  return Number.isFinite(artifact?.totalMiB) ? Number(artifact.totalMiB) : null
}

/**
 * The before/after pair to compare, from explicit --before/--after, from --baseline plus a
 * candidate directory, or from a candidate artifact recording both sides. A single snapshot
 * (one directory, or a bare growthMiB/totalMiB) is not a delta and yields null sides.
 */
export function resolveDelta({ candidatePath, baselinePath, beforePath, afterPath }) {
  if (beforePath && afterPath) {
    return { before: measure(beforePath), after: measure(afterPath), source: 'before-after' }
  }
  if (statSync(candidatePath).isDirectory()) {
    return baselinePath && statSync(baselinePath).isDirectory()
      ? { before: measure(baselinePath), after: measure(candidatePath), source: 'baseline-dir' }
      : { before: null, after: measure(candidatePath), source: 'single-directory' }
  }
  const artifact = readJsonArtifact(candidatePath)
  const before = artifact?.beforeMiB ?? artifact?.before?.totalMiB
  const after = artifact?.afterMiB ?? artifact?.after?.totalMiB
  return {
    before: Number.isFinite(before) ? Number(before) : null,
    after: Number.isFinite(after) ? Number(after) : null,
    budgetMiB: artifact?.budgetMiB,
    source: 'artifact'
  }
}

/**
 * Verifies build-cache disk growth across CACHE_PATHS as a before/after delta. A run without
 * both sides is unmeasured, and a run whose caches are empty after the build is vacuous; both
 * fail instead of passing as 0 MiB of growth.
 */
export function runVerifier({
  candidatePath,
  baselinePath = null,
  beforePath = null,
  afterPath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  budgetMiB = null
}) {
  const startedAtMs = Date.now()
  const checks = []
  const metrics = { cachePathsScanned: CACHE_PATHS.length }
  const delta = resolveDelta({ candidatePath, baselinePath, beforePath, afterPath })
  const effectiveBudgetMiB = budgetMiB ?? delta.budgetMiB ?? DEFAULT_BUDGET_MIB
  const measured = delta.before !== null && delta.after !== null
  metrics.deltaSource = delta.source
  metrics.budgetMiB = effectiveBudgetMiB
  if (delta.before !== null) {
    metrics.beforeCacheMiB = delta.before
  }
  if (delta.after !== null) {
    metrics.afterCacheMiB = delta.after
  }

  checks.push({
    id: 'disk-growth-delta-measured',
    pass: measured,
    detail: measured
      ? `Measured before=${delta.before}MiB and after=${delta.after}MiB (${delta.source})`
      : 'unmeasured: no before/after pair. Pass --before and --after (directories or {"totalMiB"} artifacts), --baseline with a candidate directory, or an artifact with beforeMiB and afterMiB; one snapshot cannot show growth.'
  })
  if (!measured) {
    metrics.measurement = 'unmeasured'
  } else if (delta.after <= 0) {
    metrics.measurement = 'vacuous'
    checks.push({
      id: 'disk-growth-non-vacuous',
      pass: false,
      detail: `vacuous: the cache paths (${CACHE_PATHS.join(', ')}) are empty after the build, so the delta cannot discriminate`
    })
  } else {
    const growthMiB = Number(Math.max(0, delta.after - delta.before).toFixed(4))
    metrics.measurement = 'delta'
    metrics.diskGrowthMiB = growthMiB
    checks.push({
      id: 'cache-disk-growth-budget',
      pass: growthMiB <= effectiveBudgetMiB,
      detail: `diskGrowthMiB=${growthMiB}MiB (budget <= ${effectiveBudgetMiB}MiB across ${CACHE_PATHS.join(', ')})`
    })
  }

  const verdict = buildVerdict({
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierDir: import.meta.dirname,
    checks,
    startedAtMs,
    metrics
  })
  writeVerdict(verdict, resultsDir)
  return verdict
}

export function main(argv = process.argv.slice(2)) {
  const args = parseTrackDArgs(argv)
  if (!args.candidatePath) {
    console.error(
      'Usage: node verify.mjs --candidate <workspace-dir|artifact.json> [--before <dir|artifact>] [--after <dir|artifact>] [--baseline <dir>] [--budget-mib <n>] [--results <dir>]'
    )
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
