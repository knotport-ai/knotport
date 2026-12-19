#!/usr/bin/env node
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildVerdict,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D8-perf-contracts'

/**
 * Verifies Vitest JSON reporter output produced by `pnpm test:perf:contracts`
 * (`vitest run --config config/vitest.performance.config.ts --reporter=json`).
 */
export function runVerifier({
  candidatePath,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAtMs = Date.now()
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  const success = artifact?.success === true
  const totalTests = artifact?.numTotalTests ?? 0
  const passedTests = artifact?.numPassedTests ?? 0
  const failedTests = artifact?.numFailedTests ?? 0
  const failedSuites = artifact?.numFailedTestSuites ?? 0

  metrics.numTotalTests = totalTests
  metrics.numPassedTests = passedTests
  metrics.numFailedTests = failedTests
  metrics.numFailedTestSuites = failedSuites

  checks.push({
    id: 'perf-contracts-non-empty',
    pass: Number.isInteger(totalTests) && totalTests > 0,
    detail: `numTotalTests=${String(totalTests)} (expected > 0)`
  })
  checks.push({
    id: 'perf-contracts-zero-failed-tests',
    pass: Number.isInteger(failedTests) && failedTests === 0,
    detail: `numFailedTests=${String(failedTests)} (expected 0)`
  })
  checks.push({
    id: 'perf-contracts-zero-failed-suites',
    pass: Number.isInteger(failedSuites) && failedSuites === 0,
    detail: `numFailedTestSuites=${String(failedSuites)} (expected 0)`
  })
  checks.push({
    id: 'perf-contracts-success-flag',
    pass: success,
    detail: `success=${String(artifact?.success)}`
  })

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
    console.error('Usage: node verify.mjs --candidate <vitest-report.json> [--results <dir>]')
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
