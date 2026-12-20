#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildVerdict,
  compareAgainstBaseline,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D4-terminal-throughput'
// Scripts this verifier executes. The immutable runner copies each one (and its imports) from the
// base ref into the sandbox tree, so the budget check never runs the candidate's copy.
export const EXEC_SCRIPTS = Object.freeze([
  'config/scripts/performance/terminal-reporting/check-terminal-perf-report-budgets.mjs'
])
// Inside the runner sandbox this is the base-ref tree root, not the candidate checkout.
const TREE_ROOT = path.resolve(import.meta.dirname, '../../../../../..')
const BUDGET_CHECK_SCRIPT = path.join(TREE_ROOT, ...EXEC_SCRIPTS[0].split('/'))
const DEFAULT_MAX_DSR_P99_MS = 100
const DEFAULT_MAX_LONGTASK_MS = 150

/**
 * Verifies terminal-perf-bench.mjs, terminal-pipeline-bench.mjs, or Playwright
 * terminal perf reports via check-terminal-perf-report-budgets.mjs.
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
    let budgetOk = false
    let detail = 'Terminal perf report budgets passed'
    try {
      execFileSync(process.execPath, [BUDGET_CHECK_SCRIPT, candidatePath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
      budgetOk = true
    } catch (error) {
      detail = (error.stderr || error.stdout || error.message).trim()
    }
    checks.push({
      id: 'terminal-perf-report-budgets',
      pass: budgetOk,
      detail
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
  } else if (Array.isArray(artifact?.summaries)) {
    const maxLongtaskBudget = budgetMs ?? DEFAULT_MAX_LONGTASK_MS
    const totalTimeouts = artifact.summaries.reduce((sum, item) => sum + (item.timedOut ?? 0), 0)
    const maxLongtaskMs = artifact.summaries.reduce(
      (max, item) => Math.max(max, item.longtaskMaxMs ?? 0),
      0
    )
    metrics.totalTimeouts = totalTimeouts
    metrics.maxLongtaskMs = maxLongtaskMs
    checks.push({
      id: 'terminal-perf-zero-timeouts',
      pass: totalTimeouts === 0,
      detail: `totalTimeouts=${totalTimeouts} (budget === 0)`
    })
    checks.push({
      id: 'terminal-perf-longtask-budget',
      pass: maxLongtaskMs <= maxLongtaskBudget,
      detail: `maxLongtaskMs=${maxLongtaskMs}ms (budget <= ${maxLongtaskBudget}ms)`
    })
  } else if (Array.isArray(artifact?.throughput)) {
    const maxDsrBudget = budgetMs ?? DEFAULT_MAX_DSR_P99_MS
    const dsrP99 = artifact.dsrUnderLoad?.p99 ?? artifact.dsrIdle?.p99 ?? 0
    const dsrTimeouts = (artifact.dsrIdle?.timeouts ?? 0) + (artifact.dsrUnderLoad?.timeouts ?? 0)
    metrics.dsrP99Ms = dsrP99
    metrics.dsrTimeouts = dsrTimeouts
    checks.push({
      id: 'terminal-pipeline-throughput-present',
      pass: artifact.throughput.length > 0,
      detail: `Recorded ${artifact.throughput.length} throughput fixture(s)`
    })
    checks.push({
      id: 'terminal-pipeline-dsr-timeouts',
      pass: dsrTimeouts === 0,
      detail: `dsrTimeouts=${dsrTimeouts} (budget === 0)`
    })
    checks.push({
      id: 'terminal-pipeline-dsr-p99',
      pass: Number.isFinite(dsrP99) && dsrP99 <= maxDsrBudget,
      detail: `dsrP99=${dsrP99}ms (budget <= ${maxDsrBudget}ms)`
    })
  } else {
    checks.push({
      id: 'terminal-artifact-recognized',
      pass: false,
      detail: 'Unrecognized terminal benchmark artifact format'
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
      'Usage: node verify.mjs --candidate <artifact.json> [--baseline <base.json>] [--results <dir>]'
    )
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
