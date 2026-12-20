#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, parseTrackDArgs, writeVerdict } from '../../../../runner/track-d-verdict.mjs'
import { runG6StaticAudit } from '../../../../runner/track-m-verdict.mjs'

const TASK_ID = 'M0-offline-retrieval-consolidation'
const VERIFIER_DIR = import.meta.dirname

export function runVerifier({
  candidatePath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  repoRoot = path.resolve(VERIFIER_DIR, '..', '..', '..', '..', '..')
} = {}) {
  const startedAtMs = Date.now()
  const checks = []
  let metrics = {}

  if (candidatePath && existsSync(candidatePath)) {
    const report = JSON.parse(readFileSync(candidatePath, 'utf8'))
    const hasSplits = Boolean(report?.splits?.dev && report?.splits?.test)
    const hasPerf = Boolean(report?.perf?.S && report?.perf?.M && report?.perf?.L)
    const hasG6 = Boolean(report?.g6 && typeof report.g6.currentLoc === 'number')
    checks.push(
      {
        id: 'm0:report-schema',
        pass: report?.schemaVersion === 1 && report?.track === 'M',
        detail: `schemaVersion=${String(report?.schemaVersion)} track=${String(report?.track)}`
      },
      {
        id: 'm0:splits-present',
        pass: hasSplits,
        detail: `dev & test splits present=${hasSplits}`
      },
      {
        id: 'm0:perf-present',
        pass: hasPerf,
        detail: `S/M/L isolated perf present=${hasPerf}`
      },
      {
        id: 'm0:g6-audit-present',
        pass: hasG6,
        detail: `g6 static audit present=${hasG6}`
      }
    )
    if (hasG6) {
      metrics = {
        g6CurrentFiles: report.g6.currentFiles,
        g6CurrentLoc: report.g6.currentLoc,
        g6NetLocReductionPct: report.g6.netLocReductionPct
      }
    }
  } else {
    const g6 = runG6StaticAudit({ repoRoot })
    checks.push({
      id: 'm0:g6-live-audit-readable',
      pass: g6.currentFiles > 0 && g6.currentLoc > 0,
      detail: `Audited ${g6.currentFiles} files / ${g6.currentLoc} LoC`
    })
    metrics = {
      g6CurrentFiles: g6.currentFiles,
      g6CurrentLoc: g6.currentLoc,
      g6NetLocReductionPct: g6.netLocReductionPct
    }
  }

  const verdict = buildVerdict({
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierDir: VERIFIER_DIR,
    checks,
    startedAtMs,
    metrics
  })
  writeVerdict(verdict, resultsDir)
  return verdict
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseTrackDArgs(process.argv.slice(2))
  const verdict = runVerifier({
    candidatePath: args.candidatePath,
    resultsDir: args.resultsDir,
    baseRef: args.baseRef,
    candidateRef: args.candidateRef
  })
  console.log(JSON.stringify(verdict, null, 2))
  process.exitCode = verdict.pass ? 0 : 1
}
