#!/usr/bin/env node
/**
 * KP-Bench Track M Before (B0) vs After (FP-Core / Ablations / FP-Full) Evaluator.
 *
 * Evaluates all Option A arms + diagnostic ablations on the exact same Track M
 * corpora, runs isolated-process performance benchmarks, runs all 6 G5 zero-tolerance
 * guardrails and the live G6 static audit, compares paired per-query outcomes against
 * the pinned untouched B0 baseline, and emits JSON + Markdown comparison scorecards.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { generateTrackMCorpus } from './track-m-corpus.mjs'
import { createOptionAArm } from './track-m-fp-arms.mjs'
import { runG5GuardrailSuite } from './track-m-g5-guardrails.mjs'
import { runG6StaticAudit } from './track-m-g6-audit.mjs'
import { collectEnvironmentFingerprint, measureArmPerformanceIsolated } from './track-m-perf.mjs'
import { aggregateSeedEvaluations } from './track-m-report.mjs'
import { createB0Arm, evaluateArmOnCorpus } from './track-m-retrieval.mjs'
import { evaluateTrackMGates } from './track-m-verdict.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const fmtPct = (v) => (typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : 'N/A')
const fmtMs = (v) => (typeof v === 'number' ? `${v.toFixed(2)} ms` : 'N/A')

export async function runOptionAComparisonSuite({
  baselineJsonPath = '/tmp/knotport-impl-348-bench/b0-baseline.json',
  splits = ['dev', 'test'],
  scales = ['S', 'M', 'L'],
  devSeeds = [1, 2, 3, 4, 5],
  testSeeds = [101, 102, 103, 104, 105],
  perfTimedQueries = 200,
  outJsonPath = null,
  outReportPath = null
} = {}) {
  const pinnedB0 = baselineJsonPath ? JSON.parse(readFileSync(baselineJsonPath, 'utf8')) : null
  const env = await collectEnvironmentFingerprint(REPO_ROOT)
  const g5 = await runG5GuardrailSuite(REPO_ROOT)
  const g6 = runG6StaticAudit(REPO_ROOT)

  const arms = [
    createOptionAArm({ id: 'FP-Core' }),
    createOptionAArm({ id: 'FP-Core-u61', useCjkBigrams: false }),
    createOptionAArm({ id: 'FP-Core-noTri', useTrigram: false }),
    createOptionAArm({ id: 'FP-Core-noPin', pinOwnerRules: false }),
    createOptionAArm({ id: 'FP-Full', runConsolidator: true })
  ]
  const b0Real = createB0Arm({ mode: 'G-real', execMode: 'exact-line-scan' })
  const b0Oracle = createB0Arm({ mode: 'G-oracle', execMode: 'exact-line-scan' })

  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-track-m-compare-'))
  const results = {}
  const verdicts = {}

  try {
    for (const split of splits) {
      results[split] = {}
      verdicts[split] = {}
      const seeds = split === 'dev' ? devSeeds : testSeeds
      for (const scale of scales) {
        const evalsByArm = Object.fromEntries([
          ['B0-G-real', []],
          ['B0-G-oracle', []],
          ...arms.map((a) => [a.id, []])
        ])
        let perfCorpusDir = null

        for (const seed of seeds) {
          const corpusDir = path.join(workDir, `${split}-${scale}-s${seed}`)
          generateTrackMCorpus({ seed, scale, split, outDir: corpusDir })
          if (perfCorpusDir === null) {
            perfCorpusDir = corpusDir
          }
          evalsByArm['B0-G-real'].push(await evaluateArmOnCorpus({ corpusDir, arm: b0Real }))
          evalsByArm['B0-G-oracle'].push(await evaluateArmOnCorpus({ corpusDir, arm: b0Oracle }))
          for (const arm of arms) {
            evalsByArm[arm.id].push(await evaluateArmOnCorpus({ corpusDir, arm }))
          }
        }

        const aggregated = {}
        for (const [armId, list] of Object.entries(evalsByArm)) {
          aggregated[armId] = aggregateSeedEvaluations(list)
        }

        const perfFpCore = measureArmPerformanceIsolated({
          corpusDir: perfCorpusDir,
          armName: 'FP-Core',
          warmupQueries: 20,
          timedQueries: perfTimedQueries
        })
        const perfFpFull = measureArmPerformanceIsolated({
          corpusDir: perfCorpusDir,
          armName: 'FP-Full',
          warmupQueries: 20,
          timedQueries: perfTimedQueries
        })
        const perfB0Real =
          pinnedB0?.perf?.[scale]?.['B0-G-real'] ??
          measureArmPerformanceIsolated({
            corpusDir: perfCorpusDir,
            armName: 'B0-G-real',
            execMode: 'os-grep',
            warmupQueries: 20,
            timedQueries: perfTimedQueries
          })
        const perfB0Oracle =
          pinnedB0?.perf?.[scale]?.['B0-G-oracle'] ??
          measureArmPerformanceIsolated({
            corpusDir: perfCorpusDir,
            armName: 'B0-G-oracle',
            execMode: 'os-grep',
            warmupQueries: 20,
            timedQueries: perfTimedQueries
          })

        // Combine paired per-query vectors across all 5 seeds for statistical gates
        const combinePerQuery = (armId) => {
          const agg = aggregated[armId]
          return {
            metrics: {
              ...agg,
              sessionStart: {
                ownerRuleVisibility: agg.ownerRuleVisibility,
                sessionStartStaleFactLeak: agg.sessionStartStaleFactLeak,
                promptBytes: agg.sessionStartBytes.p95
              }
            },
            perQuery: evalsByArm[armId].flatMap((r) => r.perQuery)
          }
        }

        const vCore = evaluateTrackMGates({
          baselineGReal: combinePerQuery('B0-G-real'),
          baselineGOracle: combinePerQuery('B0-G-oracle'),
          candidate: combinePerQuery('FP-Core'),
          candidateU61: combinePerQuery('FP-Core-u61'),
          perfBaseline: perfB0Real,
          perfCandidate: perfFpCore,
          g5,
          g6
        })
        const vFull = evaluateTrackMGates({
          baselineGReal: combinePerQuery('B0-G-real'),
          baselineGOracle: combinePerQuery('B0-G-oracle'),
          candidate: combinePerQuery('FP-Full'),
          candidateU61: combinePerQuery('FP-Core-u61'),
          perfBaseline: perfB0Real,
          perfCandidate: perfFpFull,
          g5,
          g6
        })

        results[split][scale] = {
          seeds,
          arms: aggregated,
          perf: {
            'B0-G-real': perfB0Real,
            'B0-G-oracle': perfB0Oracle,
            'FP-Core': perfFpCore,
            'FP-Full': perfFpFull
          }
        }
        verdicts[split][scale] = { 'FP-Core': vCore, 'FP-Full': vFull }
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }

  const primaryTestL = verdicts.test?.L ?? verdicts[splits.at(-1)]?.[scales.at(-1)]
  const payload = {
    schemaVersion: 2,
    benchmark: 'KP-Bench Track M (Before B0 vs After FP-Core & FP-Full)',
    baselineSource: baselineJsonPath,
    environment: env,
    g5,
    g6,
    results,
    verdicts,
    primaryPass: Boolean(
      primaryTestL?.['FP-Core']?.allPassed && primaryTestL?.['FP-Full']?.allPassed
    )
  }

  const markdown = renderComparisonMarkdown(payload)
  if (outJsonPath) {
    mkdirSync(path.dirname(path.resolve(outJsonPath)), { recursive: true })
    writeFileSync(path.resolve(outJsonPath), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
  if (outReportPath) {
    mkdirSync(path.dirname(path.resolve(outReportPath)), { recursive: true })
    writeFileSync(path.resolve(outReportPath), markdown, 'utf8')
  }
  return { payload, markdown }
}

export function renderComparisonMarkdown(payload) {
  const lines = [
    '# KP-Bench Track M — Before (`B0`) vs After (`FP-Core` & `FP-Full`) Report',
    '',
    `- **Recorded at**: ${payload.environment.recordedAt}`,
    `- **Git HEAD**: \`${payload.environment.gitHead}\``,
    `- **Environment**: ${payload.environment.os} (${payload.environment.arch}), Node ${payload.environment.nodeVersion}, SQLite ${payload.environment.sqliteVersion}, ICU ${payload.environment.icuVersion}`,
    `- **Primary Scale L (test) Overall Verdict**: **${payload.primaryPass ? 'PASS (ALL GATES G1, G1-pin, G2, G3, G5, G6)' : 'FAIL'}**`,
    ''
  ]

  for (const [split, scaleMap] of Object.entries(payload.results)) {
    lines.push(`## Split: \`${split}\``, '')
    for (const [scale, data] of Object.entries(scaleMap)) {
      lines.push(`### Scale ${scale} (seeds: ${data.seeds.join(', ')})`, '')
      lines.push(
        '| Arm | R@1 | R@5 (95% CI) | CJK R@5 | ZH R@5 | Exact-Sym@1 | Super-Rej | Stale@5 | Temp Rec | Temp Wrong | Abstain | Owner Vis (EN/ZH) | Prompt B (p95) | Search p95 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
      )
      for (const armId of [
        'B0-G-real',
        'B0-G-oracle',
        'FP-Core',
        'FP-Full',
        'FP-Core-u61',
        'FP-Core-noTri',
        'FP-Core-noPin'
      ]) {
        const m = data.arms[armId]
        if (!m) {
          continue
        }
        const p = data.perf[armId]
        const ci = m.overallRecallAt5Wilson95Pct
        lines.push(
          `| \`${armId}\` | ${fmtPct(m.overallRecallAt1)} | ${fmtPct(m.overallRecallAt5)} [${ci[0].toFixed(1)}%, ${ci[1].toFixed(1)}%] | ${fmtPct(m.cjkRecallAt5)} | ${fmtPct(m.zhRecallAt5)} | ${fmtPct(m.exactSymbolHitAt1)} | ${fmtPct(m.supersededRuleRejection)} | ${fmtPct(m.staleFactLeakTop5)} | ${fmtPct(m.temporalAnchorableRecall)} | ${m.temporalWrongResolutions} | ${fmtPct(m.abstentionPrecision)} | ${fmtPct(m.ownerRuleVisibility.en)} / ${fmtPct(m.ownerRuleVisibility.zh)} | ${m.sessionStartBytes.p95} B | ${p ? fmtMs(p.recallLatencyP95Ms) : '—'} |`
        )
      }
      lines.push('')
      const vCore = payload.verdicts[split][scale]['FP-Core']
      const vFull = payload.verdicts[split][scale]['FP-Full']
      lines.push(
        `- **FP-Core Gates**: ${Object.entries(vCore.gates)
          .map(([k, g]) => `${k}=${g.pass ? 'PASS' : 'FAIL'}`)
          .join(', ')}`
      )
      lines.push(
        `- **FP-Full Gates**: ${Object.entries(vFull.gates)
          .map(([k, g]) => `${k}=${g.pass ? 'PASS' : 'FAIL'}`)
          .join(', ')}`
      )
      const pc = data.perf['FP-Core']
      lines.push(
        `- **FP-Core Perf Budgets**: coldBuild=${fmtMs(pc.coldBuildMs)}, noopSyncP95=${fmtMs(pc.noopSyncP95Ms)}, incSyncP95=${fmtMs(pc.incrementalSyncP95Ms)}, fold10k=${fmtMs(pc.ledgerFold10kMs)}, indexSize=${pc.indexSizeMiB} MiB, rssDelta=${pc.rssDeltaMiB} MiB`
      )
      lines.push('')
    }
  }

  lines.push('## G5 Zero-Tolerance Guardrails', '')
  for (const c of payload.g5.checks) {
    lines.push(`- **${c.id}**: ${c.pass ? 'PASS' : 'FAIL'} — ${c.detail}`)
  }
  lines.push('', '## G6 Code-Deletion & Zero-Regex Audit', '')
  lines.push(
    `- Production files: **${payload.g6.currentFiles}** (vs B0 ${payload.g6.baselineFiles})`,
    `- Production LoC: **${payload.g6.currentLoc}** (vs B0 ${payload.g6.baselineLoc}, **${payload.g6.netLocReductionPct}%** reduction)`,
    `- Legacy files deleted: **${payload.g6.legacyFilesDeleted}/${payload.g6.legacyDeleteLedgerTotal}**`
  )
  for (const c of payload.g6.checks) {
    lines.push(`- **${c.id}**: ${c.pass ? 'PASS' : 'FAIL'} — ${c.detail}`)
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

function parseFlags(argv) {
  const m = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i]
    if (!t.startsWith('--')) {
      continue
    }
    const eq = t.indexOf('=')
    if (eq !== -1) {
      m.set(t.slice(2, eq), t.slice(eq + 1))
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      m.set(t.slice(2), argv[i + 1])
      i += 1
    } else {
      m.set(t.slice(2), 'true')
    }
  }
  return m
}

export async function main(argv = process.argv.slice(2)) {
  const flags = parseFlags(argv)
  const splits = (flags.get('splits') ?? 'dev,test').split(',').filter(Boolean)
  const scales = (flags.get('scales') ?? 'S,M,L').split(',').filter(Boolean)
  const outJsonPath = flags.get('out-json') ?? '/tmp/knotport-impl-348-bench/final-comparison.json'
  const outReportPath = flags.get('out-report') ?? '/tmp/knotport-impl-348-bench/final-report.md'
  const baselineJsonPath = flags.get('baseline') ?? '/tmp/knotport-impl-348-bench/b0-baseline.json'
  const perfTimedQueries = Number.parseInt(flags.get('perf-timed') ?? '200', 10)
  const { payload, markdown } = await runOptionAComparisonSuite({
    baselineJsonPath,
    splits,
    scales,
    perfTimedQueries,
    outJsonPath,
    outReportPath
  })
  console.log(markdown)
  return payload.primaryPass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (err) => {
      console.error(err)
      process.exitCode = 1
    }
  )
}
