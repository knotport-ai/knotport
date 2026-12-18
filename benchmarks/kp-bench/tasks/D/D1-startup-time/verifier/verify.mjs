#!/usr/bin/env node
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildVerdict,
  compareAgainstBaseline,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D1-startup-time'
const DEFAULT_MAX_STARTUP_MS = 5000

/**
 * Verifies startup-time-bench.mjs (summaryMedianMs) and daemon-coldstart-bench.mjs
 * (summaryMedian) artifacts against absolute budgets and optional baseline deltas.
 */
export function runVerifier({
  candidatePath,
  baselinePath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  budgetMs = null,
  maxRegressionPct = 15
}) {
  const startedAtMs = Date.now()
  const maxMs = budgetMs ?? DEFAULT_MAX_STARTUP_MS
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  const artifactValid = artifact?.valid !== false && artifact?.status !== 'failed'
  checks.push({
    id: 'artifact-valid',
    pass: artifactValid,
    detail: artifactValid ? 'Startup benchmark artifact is valid' : 'Artifact is marked invalid'
  })

  const summary = artifact?.summaryMedianMs ?? artifact?.summaryMedian ?? null
  if (!summary || typeof summary !== 'object') {
    checks.push({
      id: 'summary-present',
      pass: false,
      detail: 'Expected summaryMedianMs or summaryMedian in startup artifact'
    })
  } else {
    const entries = Object.entries(summary).filter(([, value]) => Number.isFinite(value))
    checks.push({
      id: 'summary-present',
      pass: entries.length > 0,
      detail: `Found ${entries.length} numeric startup metric(s)`
    })
    for (const [key, value] of entries) {
      if (key.endsWith('Count') || key.endsWith('After')) {
        continue
      }
      metrics[key] = value
      checks.push({
        id: `budget:${key}`,
        pass: value <= maxMs,
        detail: `${key}=${value}ms (budget <= ${maxMs}ms)`
      })
    }
  }

  if (baselinePath) {
    const { checks: deltaChecks } = compareAgainstBaseline({
      baselinePath,
      candidatePath,
      title: `${TASK_ID} comparison`,
      maxRegressionPct
    })
    checks.push(...deltaChecks)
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
      'Usage: node verify.mjs --candidate <artifact.json> [--baseline <base.json>] [--results <dir>]'
    )
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
