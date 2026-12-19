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

const TASK_ID = 'D2-main-thread-jank'
const DEFAULT_MAX_GAP_MS = 250

/**
 * Verifies main-thread-jank-bench.mjs artifacts against event-loop stall budgets
 * and optional baseline delta limits.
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
  const maxGapBudgetMs = budgetMs ?? DEFAULT_MAX_GAP_MS
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  const outcomeOk = artifact?.outcome === 'ok'
  checks.push({
    id: 'benchmark-outcome-ok',
    pass: outcomeOk,
    detail: `outcome=${String(artifact?.outcome ?? 'missing')}`
  })

  const totals = artifact?.totals
  if (!totals || typeof totals !== 'object') {
    checks.push({
      id: 'totals-present',
      pass: false,
      detail: 'Missing totals object in main-thread-jank artifact'
    })
  } else {
    const maxGapMs = totals.maxGapMs
    const gapsOver250Ms = totals.gapsOver250Ms ?? 0
    if (Number.isFinite(maxGapMs)) {
      metrics.maxGapMs = maxGapMs
      metrics.gapsOver250Ms = gapsOver250Ms
    }
    checks.push({
      id: 'max-event-loop-gap',
      pass: Number.isFinite(maxGapMs) && maxGapMs <= maxGapBudgetMs,
      detail: `maxGapMs=${String(maxGapMs)}ms (budget <= ${maxGapBudgetMs}ms)`
    })
    checks.push({
      id: 'zero-stalls-over-250ms',
      pass: Number.isFinite(gapsOver250Ms) && gapsOver250Ms === 0,
      detail: `gapsOver250Ms=${String(gapsOver250Ms)} (budget === 0)`
    })
  }

  if (baselinePath) {
    if (artifact?.summary) {
      const { checks: deltaChecks } = compareAgainstBaseline({
        baselinePath,
        candidatePath,
        title: `${TASK_ID} comparison`,
        maxRegressionPct
      })
      checks.push(...deltaChecks)
    } else {
      const baseline = readJsonArtifact(baselinePath)
      const baseGap = baseline?.totals?.maxGapMs
      const candGap = totals?.maxGapMs
      if (Number.isFinite(baseGap) && Number.isFinite(candGap)) {
        const limit = baseGap * (1 + maxRegressionPct / 100) + 10
        checks.push({
          id: 'delta:maxGapMs',
          pass: candGap <= limit,
          detail: `maxGapMs baseline=${baseGap}ms candidate=${candGap}ms (limit <= ${limit.toFixed(1)}ms)`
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
