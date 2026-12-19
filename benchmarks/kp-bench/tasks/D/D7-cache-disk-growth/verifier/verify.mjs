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

/**
 * Verifies build-cache disk growth across CACHE_PATHS (either by scanning a
 * workspace directory or inspecting a pre-recorded JSON measurement artifact).
 */
export function runVerifier({
  candidatePath,
  baselinePath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  budgetMiB = null
}) {
  const startedAtMs = Date.now()
  const checks = []
  const metrics = {}
  const stat = statSync(candidatePath)

  let growthMiB = 0
  let effectiveBudgetMiB = budgetMiB ?? DEFAULT_BUDGET_MIB

  if (stat.isDirectory()) {
    const candidateMeasurement = measureCacheDirectoryBytes(candidatePath, CACHE_PATHS)
    metrics.candidateCacheMiB = candidateMeasurement.totalMiB
    metrics.cachePathsScanned = CACHE_PATHS.length
    if (baselinePath && statSync(baselinePath).isDirectory()) {
      const baselineMeasurement = measureCacheDirectoryBytes(baselinePath, CACHE_PATHS)
      metrics.baselineCacheMiB = baselineMeasurement.totalMiB
      growthMiB = Number(
        Math.max(0, candidateMeasurement.totalMiB - baselineMeasurement.totalMiB).toFixed(4)
      )
    } else {
      growthMiB = candidateMeasurement.totalMiB
    }
  } else {
    const artifact = readJsonArtifact(candidatePath)
    effectiveBudgetMiB = budgetMiB ?? artifact?.budgetMiB ?? DEFAULT_BUDGET_MIB
    if (Number.isFinite(artifact?.afterMiB) && Number.isFinite(artifact?.beforeMiB)) {
      growthMiB = Number(Math.max(0, artifact.afterMiB - artifact.beforeMiB).toFixed(4))
    } else if (Number.isFinite(artifact?.growthMiB)) {
      growthMiB = Number(artifact.growthMiB)
    } else if (Number.isFinite(artifact?.totalMiB)) {
      growthMiB = Number(artifact.totalMiB)
    } else {
      checks.push({
        id: 'disk-growth-metric-present',
        pass: false,
        detail: 'Expected afterMiB/beforeMiB, growthMiB, or totalMiB in cache artifact'
      })
    }
  }

  metrics.diskGrowthMiB = growthMiB
  metrics.budgetMiB = effectiveBudgetMiB

  if (checks.length === 0) {
    checks.push({
      id: 'cache-disk-growth-budget',
      pass: Number.isFinite(growthMiB) && growthMiB <= effectiveBudgetMiB,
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
      'Usage: node verify.mjs --candidate <workspace-dir|artifact.json> [--baseline <dir>] [--budget-mib <n>] [--results <dir>]'
    )
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
