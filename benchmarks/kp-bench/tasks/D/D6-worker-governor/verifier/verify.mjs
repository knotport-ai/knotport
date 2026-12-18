#!/usr/bin/env node
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildVerdict,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D6-worker-governor'

/**
 * Verifies JSON reports produced by config/scripts/performance/worker-governor.mjs --json.
 */
export function runVerifier({
  candidatePath,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  maxRegressionPct = 25
}) {
  const startedAtMs = Date.now()
  const artifact = readJsonArtifact(candidatePath)
  const checks = []
  const metrics = {}

  const staticSummary = artifact?.summary?.static
  const adaptiveSummary = artifact?.summary?.adaptive
  const hasBothModes = Boolean(staticSummary && adaptiveSummary)
  checks.push({
    id: 'governor-both-modes-present',
    pass: hasBothModes,
    detail: hasBothModes
      ? 'Both static and adaptive governor summaries present'
      : 'Missing static or adaptive summary in governor JSON artifact'
  })

  if (hasBothModes) {
    const adaptiveStalls = adaptiveSummary.stalls?.worst ?? 0
    const adaptiveReversals = adaptiveSummary.reversals?.worst ?? 0
    const staticP95 = staticSummary.lateness?.p95
    const adaptiveP95 = adaptiveSummary.lateness?.p95
    const latenessLimit = Number.isFinite(staticP95)
      ? staticP95 * (1 + maxRegressionPct / 100) + 5
      : null

    metrics.adaptiveStallsWorst = adaptiveStalls
    metrics.adaptiveReversalsWorst = adaptiveReversals
    if (Number.isFinite(staticP95)) {
      metrics.staticLatenessP95Ms = staticP95
    }
    if (Number.isFinite(adaptiveP95)) {
      metrics.adaptiveLatenessP95Ms = adaptiveP95
    }

    checks.push({
      id: 'adaptive-zero-stalls',
      pass: Number.isFinite(adaptiveStalls) && adaptiveStalls <= 0,
      detail: `adaptive.stalls.worst=${String(adaptiveStalls)} (budget === 0)`
    })
    checks.push({
      id: 'adaptive-bounded-reversals',
      pass: Number.isFinite(adaptiveReversals) && adaptiveReversals <= 1,
      detail: `adaptive.reversals.worst=${String(adaptiveReversals)} (budget <= 1)`
    })
    checks.push({
      id: 'adaptive-lateness-p95-budget',
      pass: latenessLimit !== null && Number.isFinite(adaptiveP95) && adaptiveP95 <= latenessLimit,
      detail: `adaptive.lateness.p95=${String(adaptiveP95)}ms vs static=${String(staticP95)}ms (limit <= ${latenessLimit === null ? 'n/a' : latenessLimit.toFixed(2)}ms)`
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
    console.error('Usage: node verify.mjs --candidate <worker-governor.json> [--results <dir>]')
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
