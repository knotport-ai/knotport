#!/usr/bin/env node
/**
 * KP-Bench Track M Verdict Engine (G1-G6) and CLI Entry Point.
 */

import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { exactMcNemarTest, holmAdjust, pairedBootstrapDelta } from './stats-paired.mjs'
import { LEGACY_MEMORY_AUDIT_BASELINE, runG6StaticAudit } from './track-m-g6-audit.mjs'
import {
  aggregateSeedEvaluations,
  renderB0BaselineMarkdown,
  runB0BaselineSuite
} from './track-m-report.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

export {
  aggregateSeedEvaluations,
  LEGACY_MEMORY_AUDIT_BASELINE,
  renderB0BaselineMarkdown,
  runB0BaselineSuite,
  runG6StaticAudit
}

/**
 * Evaluate pre-registered G1-G6 pass/fail gates comparing candidate arm(s) against B0.
 */
export function evaluateTrackMGates({
  baselineGReal,
  baselineGOracle,
  candidate,
  candidateU61 = null,
  candidateGloss = null,
  perfBaseline = null,
  perfCandidate = null,
  e2e = null,
  g5 = null,
  g6 = null,
  heldOutRecallAt5 = null
}) {
  const gates = {}

  if (baselineGReal && baselineGOracle && candidate) {
    const baseRealR5 = baselineGReal.perQuery.filter((q) => !q.absent).map((q) => (q.hit5 ? 1 : 0))
    const baseOracR5 = baselineGOracle.perQuery
      .filter((q) => !q.absent)
      .map((q) => (q.hit5 ? 1 : 0))
    const candR5 = candidate.perQuery.filter((q) => !q.absent).map((q) => (q.hit5 ? 1 : 0))
    const strata = candidate.perQuery.filter((q) => !q.absent).map((q) => q.queryClass)

    const vsReal = pairedBootstrapDelta(baseRealR5, candR5, { strata, seed: 101 })
    const vsOracle = pairedBootstrapDelta(baseOracR5, candR5, { strata, seed: 102 })

    const baseRealCjk = baselineGReal.perQuery
      .filter((q) => !q.absent && (q.lang === 'zh' || q.lang === 'mixed'))
      .map((q) => (q.hit5 ? 1 : 0))
    const candCjk = candidate.perQuery
      .filter((q) => !q.absent && (q.lang === 'zh' || q.lang === 'mixed'))
      .map((q) => (q.hit5 ? 1 : 0))
    const cjkVsReal = pairedBootstrapDelta(baseRealCjk, candCjk, { seed: 103 })

    let cjkVsU61 = null
    if (candidateU61) {
      const u61Cjk = candidateU61.perQuery
        .filter((q) => !q.absent && (q.lang === 'zh' || q.lang === 'mixed'))
        .map((q) => (q.hit5 ? 1 : 0))
      cjkVsU61 = pairedBootstrapDelta(u61Cjk, candCjk, { seed: 104 })
    }

    const cm = candidate.metrics
    const g1Pass =
      vsReal.delta >= 0.15 &&
      vsReal.ci95[0] > 0 &&
      vsOracle.delta >= 0.15 &&
      vsOracle.ci95[0] > 0 &&
      cjkVsReal.delta >= 0.25 &&
      (cjkVsU61 === null || cjkVsU61.delta >= 0.2) &&
      cm.exactSymbolHitAt1 >= 0.95 &&
      cm.nearMissConfusionTop1 <= 0.02 &&
      cm.abstentionPrecision >= 0.9

    gates.G1 = {
      pass: g1Pass,
      overallDeltaVsGReal: vsReal,
      overallDeltaVsGOracle: vsOracle,
      cjkDeltaVsGReal: cjkVsReal,
      cjkDeltaVsU61: cjkVsU61,
      exactSymbolHitAt1: cm.exactSymbolHitAt1,
      nearMissConfusionTop1: cm.nearMissConfusionTop1,
      abstentionPrecision: cm.abstentionPrecision
    }

    if (candidateGloss) {
      const candXs = candidate.perQuery
        .filter((q) => q.queryClass === 'Q-xs-shared' || q.queryClass === 'Q-xs-pure')
        .map((q) => (q.hit5 ? 1 : 0))
      const glossXs = candidateGloss.perQuery
        .filter((q) => q.queryClass === 'Q-xs-shared' || q.queryClass === 'Q-xs-pure')
        .map((q) => (q.hit5 ? 1 : 0))
      const xsDelta = pairedBootstrapDelta(candXs, glossXs, { seed: 105 })
      const exactDrop = cm.exactSymbolHitAt1 - candidateGloss.metrics.exactSymbolHitAt1
      gates['G1-xs'] = {
        pass: xsDelta.delta >= 0.1 && xsDelta.ci95[0] > 0 && exactDrop <= 0.01,
        xsDelta,
        exactSymbolDrop: Number(exactDrop.toFixed(6))
      }
    }

    const ss = cm.sessionStart
    gates['G1-pin'] = {
      pass:
        ss.ownerRuleVisibility.en === 1 &&
        ss.ownerRuleVisibility.zh === 1 &&
        ss.ownerRuleVisibility.overall === 1 &&
        ss.sessionStartStaleFactLeak === 0,
      ownerRuleVisibility: ss.ownerRuleVisibility,
      sessionStartStaleFactLeak: ss.sessionStartStaleFactLeak
    }

    gates.G2 = {
      pass:
        cm.supersededRuleRejection >= 0.95 &&
        cm.staleFactLeakTop5 <= 0.02 &&
        cm.temporalWrongResolutions === 0 &&
        cm.temporalAnchorableRecall >= 0.9 &&
        cm.temporalAmbiguousUntouched === 1,
      supersededRuleRejection: cm.supersededRuleRejection,
      staleFactLeakTop5: cm.staleFactLeakTop5,
      temporalWrongResolutions: cm.temporalWrongResolutions,
      temporalAnchorableRecall: cm.temporalAnchorableRecall,
      temporalAmbiguousUntouched: cm.temporalAmbiguousUntouched
    }
  }

  if (perfCandidate) {
    const bytesOk =
      perfCandidate.sessionStartBytes <= 25_600 &&
      (!perfBaseline || perfCandidate.sessionStartBytes <= perfBaseline.sessionStartBytes)
    const latencyOk = perfCandidate.recallLatencyP95Ms <= 50
    const coldBuildOk = perfCandidate.coldBuildMs === null || perfCandidate.coldBuildMs <= 500
    const noopOk = perfCandidate.noopSyncP95Ms === null || perfCandidate.noopSyncP95Ms <= 10
    const incOk =
      perfCandidate.incrementalSyncP95Ms === null || perfCandidate.incrementalSyncP95Ms <= 15
    const foldOk = perfCandidate.ledgerFold10kMs === null || perfCandidate.ledgerFold10kMs <= 10
    const sizeOk = perfCandidate.indexSizeMiB === null || perfCandidate.indexSizeMiB <= 10
    const rssOk = perfCandidate.rssDeltaMiB <= 20
    gates.G3 = {
      pass:
        perfCandidate.valid &&
        bytesOk &&
        latencyOk &&
        coldBuildOk &&
        noopOk &&
        incOk &&
        foldOk &&
        sizeOk &&
        rssOk,
      perfCandidate
    }
  }

  if (e2e && Array.isArray(e2e.comparisons) && e2e.comparisons.length > 0) {
    const rawPs = e2e.comparisons.map(
      (c) => exactMcNemarTest(c.baselinePass, c.candidatePass).pValue
    )
    const adjPs = holmAdjust(rawPs)
    const details = e2e.comparisons.map((c, idx) => {
      const mcnemar = exactMcNemarTest(c.baselinePass, c.candidatePass)
      const boot = pairedBootstrapDelta(
        c.baselinePass.map((v) => (v ? 1 : 0)),
        c.candidatePass.map((v) => (v ? 1 : 0)),
        { seed: 200 + idx }
      )
      const pAdj = adjPs[idx]
      const passRateGain = pAdj < 0.05 && boot.ci95[0] > 0
      const tokenNonInferior =
        boot.delta >= 0 && typeof c.tokenDeltaPct === 'number' && c.tokenDeltaPct <= -10
      return {
        label: c.label,
        mcnemar,
        pAdjusted: pAdj,
        bootstrap: boot,
        pass: passRateGain || tokenNonInferior
      }
    })
    gates.G4 = {
      pass: details.every((d) => d.pass),
      comparisons: details
    }
  }

  if (g5) {
    gates.G5 = {
      pass: Boolean(g5.pass),
      ...g5
    }
  }

  if (g6) {
    gates.G6 = g6
  }

  const overfitSuspect =
    heldOutRecallAt5 !== null &&
    candidate &&
    Math.abs(heldOutRecallAt5 - candidate.metrics.overallRecallAt5) > 0.05

  return {
    allPassed: Object.values(gates).every((g) => g.pass) && !overfitSuspect,
    overfitSuspect,
    gates
  }
}

function parseCliArgs(argv) {
  const flags = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      continue
    }
    const eq = token.indexOf('=')
    if (eq !== -1) {
      flags.set(token.slice(2, eq), token.slice(eq + 1))
    } else {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        i += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

export async function main(argv = process.argv.slice(2)) {
  const flags = parseCliArgs(argv)
  const command = argv[0] ?? 'help'

  if (command === 'g6-audit') {
    const g6 = runG6StaticAudit({
      repoRoot: flags.has('repo-root') ? path.resolve(flags.get('repo-root')) : REPO_ROOT
    })
    console.log(JSON.stringify(g6, null, 2))
    return g6.pass ? 0 : 1
  }

  if (command === 'run-b0') {
    const outJsonPath = flags.get('out-json') ?? null
    const outMdPath = flags.get('out-md') ?? null
    const timedPerfQueries = Number.parseInt(flags.get('timed-queries') ?? '200', 10)
    const { markdown } = await runB0BaselineSuite({
      timedPerfQueries,
      outJsonPath,
      outMdPath
    })
    if (!outMdPath) {
      process.stdout.write(markdown)
    } else {
      console.log(`B0 baseline saved to ${outJsonPath ?? '(no json)'} and ${outMdPath}`)
    }
    return 0
  }

  console.log(
    [
      'KP-Bench Track M Verdict & Baseline CLI',
      'Usage:',
      '  node benchmarks/kp-bench/runner/track-m-verdict.mjs run-b0 [--out-json <path>] [--out-md <path>] [--timed-queries 200]',
      '  node benchmarks/kp-bench/runner/track-m-verdict.mjs g6-audit [--repo-root <dir>]'
    ].join('\n')
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err))
      process.exitCode = 1
    }
  )
}
