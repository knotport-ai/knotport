#!/usr/bin/env node
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import KNOWN_FAILURES from './known-failures.json' with { type: 'json' }
import {
  buildVerdict,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D8-perf-contracts'

/** Allowlisted entries as `file\0test` keys; `test: '*'` allows a whole-file failure. */
function allowlistKeys(knownFailures) {
  return new Set(knownFailures.failures.map((entry) => `${entry.file}\0${entry.test}`))
}

function repoRelative(fileName, knownFiles) {
  const normalized = String(fileName ?? '').replaceAll('\\', '/')
  return (
    knownFiles.find((file) => normalized === file || normalized.endsWith(`/${file}`)) ?? normalized
  )
}

/**
 * Failing tests in a Vitest JSON report, as { file, test } pairs. A file that failed without a
 * failing test (it did not load, or a hook threw) is reported with test '*'.
 */
export function collectFailures(report, knownFiles = []) {
  const failures = []
  for (const result of report?.testResults ?? []) {
    const file = repoRelative(result.name, knownFiles)
    const failed = (result.assertionResults ?? []).filter((item) => item.status === 'failed')
    for (const item of failed) {
      failures.push({ file, test: item.fullName ?? item.title })
    }
    if (failed.length === 0 && result.status === 'failed') {
      failures.push({ file, test: '*' })
    }
  }
  return failures
}

/**
 * Verifies Vitest JSON reporter output produced by `pnpm test:perf:contracts`
 * (`vitest run --config config/vitest.performance.config.ts --reporter=json`) as a ratchet: a
 * failure in the committed known-failures list is tolerated, any other failure is a regression,
 * and a listed test that now passes is reported so the list can shrink.
 */
export function runVerifier({
  candidatePath,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  knownFailures = KNOWN_FAILURES
}) {
  const startedAtMs = Date.now()
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  const totalTests = artifact?.numTotalTests ?? 0
  const failedTests = artifact?.numFailedTests ?? 0
  metrics.numTotalTests = totalTests
  metrics.numPassedTests = artifact?.numPassedTests ?? 0
  metrics.numFailedTests = failedTests
  metrics.numFailedTestSuites = artifact?.numFailedTestSuites ?? 0

  checks.push({
    id: 'perf-contracts-non-empty',
    pass: Number.isInteger(totalTests) && totalTests > 0,
    detail: `numTotalTests=${String(totalTests)} (expected > 0)`
  })

  const perTest = Array.isArray(artifact?.testResults)
  if (!perTest) {
    checks.push({
      id: 'perf-contracts-no-new-failures',
      pass: failedTests === 0,
      detail:
        failedTests === 0
          ? 'No failures reported'
          : `numFailedTests=${String(failedTests)} without per-test results; rerun with --reporter=json so failures can be matched against the known-failures list`
    })
  } else {
    const knownFiles = [...new Set(knownFailures.failures.map((entry) => entry.file))]
    const allowed = allowlistKeys(knownFailures)
    const failures = collectFailures(artifact, knownFiles)
    const failing = new Set(failures.map((entry) => `${entry.file}\0${entry.test}`))
    const regressions = failures.filter(
      (entry) => !allowed.has(`${entry.file}\0${entry.test}`) && !allowed.has(`${entry.file}\0*`)
    )
    const fixed = knownFailures.failures.filter(
      (entry) => entry.test !== '*' && !failing.has(`${entry.file}\0${entry.test}`)
    )
    metrics.knownFailures = knownFailures.failures.length
    metrics.toleratedFailures = failures.length - regressions.length
    metrics.newFailures = regressions.length
    metrics.fixedKnownFailures = fixed.length
    checks.push({
      id: 'perf-contracts-no-new-failures',
      pass: regressions.length === 0,
      detail:
        regressions.length === 0
          ? `No failures outside the ${knownFailures.failures.length}-entry known-failures list (${metrics.toleratedFailures} tolerated)`
          : `New failures: ${regressions.map((entry) => `${entry.file} > ${entry.test}`).join('; ')}`
    })
    if (fixed.length > 0) {
      metrics.shrinkKnownFailures = fixed.map((entry) => `${entry.file} > ${entry.test}`)
    }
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
    console.error('Usage: node verify.mjs --candidate <vitest-report.json> [--results <dir>]')
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
