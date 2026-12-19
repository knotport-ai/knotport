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

const TASK_ID = 'D3-paint-latency'
const DEFAULT_BUDGET_MS = 200

/**
 * Verifies workspace-switch-paint-latency.mjs artifacts (verdictMs/budgetMs/pass)
 * or Playwright layout-latency-budget JSON reports.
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
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  if (Array.isArray(artifact?.suites)) {
    const failedSpecs = []
    function walkSuites(suites) {
      for (const suite of suites ?? []) {
        for (const spec of suite.specs ?? []) {
          if (spec.ok === false) {
            failedSpecs.push(spec.title ?? 'unnamed spec')
          }
        }
        walkSuites(suite.suites)
      }
    }
    walkSuites(artifact.suites)
    checks.push({
      id: 'playwright-layout-latency-specs',
      pass: failedSpecs.length === 0,
      detail:
        failedSpecs.length === 0
          ? 'All layout latency budget specs passed'
          : `Failed specs: ${failedSpecs.join(', ')}`
    })
    if (baselinePath) {
      const { checks: deltaChecks } = compareAgainstBaseline({
        baselinePath,
        candidatePath,
        title: `${TASK_ID} comparison`,
        maxRegressionPct
      })
      checks.push(...deltaChecks)
    }
  } else {
    const effectiveBudget = budgetMs ?? artifact?.budgetMs ?? DEFAULT_BUDGET_MS
    const verdictMs = artifact?.verdictMs
    const reportedPass = artifact?.pass === true
    if (Number.isFinite(verdictMs)) {
      metrics.verdictMs = verdictMs
      metrics.budgetMs = effectiveBudget
    }
    checks.push({
      id: 'paint-latency-budget',
      pass: Number.isFinite(verdictMs) && verdictMs <= effectiveBudget,
      detail: `verdictMs=${String(verdictMs)}ms (budget <= ${effectiveBudget}ms)`
    })
    checks.push({
      id: 'paint-latency-reported-pass',
      pass: reportedPass,
      detail: `reported pass=${String(artifact?.pass)}`
    })
    if (baselinePath) {
      const baseline = readJsonArtifact(baselinePath)
      const baseMs = baseline?.verdictMs
      if (Number.isFinite(baseMs) && Number.isFinite(verdictMs)) {
        const limit = baseMs * (1 + maxRegressionPct / 100) + 5
        checks.push({
          id: 'delta:verdictMs',
          pass: verdictMs <= limit,
          detail: `verdictMs baseline=${baseMs}ms candidate=${verdictMs}ms (limit <= ${limit.toFixed(1)}ms)`
        })
      }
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
