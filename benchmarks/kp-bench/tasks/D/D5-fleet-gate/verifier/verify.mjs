#!/usr/bin/env node
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildVerdict,
  parseTrackDArgs,
  readJsonArtifact,
  writeVerdict
} from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'D5-fleet-gate'

/**
 * Verifies raw JSON artifacts emitted by config/scripts/performance/fleet-gate/run-fleet-gate.mjs.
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

  const resultValue = artifact?.result
  const incomplete = Array.isArray(artifact?.incomplete) ? artifact.incomplete : []
  const rows = Array.isArray(artifact?.rows) ? artifact.rows : []
  const failedRows = rows.filter((row) => row?.verdict === 'FAIL')

  metrics.rowCount = rows.length
  metrics.failedRowCount = failedRows.length
  metrics.incompleteCount = incomplete.length

  checks.push({
    id: 'fleet-gate-result-pass',
    pass: resultValue === 'PASS',
    detail: `fleet-gate result=${String(resultValue ?? 'missing')} (expected PASS)`
  })
  checks.push({
    id: 'fleet-gate-zero-incomplete',
    pass: incomplete.length === 0,
    detail:
      incomplete.length === 0
        ? 'No incomplete fleet scenarios'
        : `Incomplete scenarios: ${incomplete.join('; ')}`
  })
  checks.push({
    id: 'fleet-gate-zero-failed-rows',
    pass: failedRows.length === 0,
    detail:
      failedRows.length === 0
        ? `All ${rows.length} fleet metric row(s) passed`
        : `${failedRows.length} failed row(s): ${failedRows.map((row) => `${row.scenario}:${row.metric?.key ?? 'metric'}`).join(', ')}`
  })

  const verdict = buildVerdict({
    taskId: TASK_ID,
    baseRef: artifact?.oldSha ?? baseRef,
    candidateRef: artifact?.newSha ?? candidateRef,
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
    console.error('Usage: node verify.mjs --candidate <fleet-gate.json> [--results <dir>]')
    return 1
  }
  return runVerifier(args).pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
