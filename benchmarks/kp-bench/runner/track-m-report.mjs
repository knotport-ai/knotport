/**
 * Track M B0 baseline runner, multi-seed aggregation, and Markdown scorecard renderer.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { percentile, wilson95 } from './stats-paired.mjs'
import { generateTrackMCorpus } from './track-m-corpus.mjs'
import { runG6StaticAudit } from './track-m-g6-audit.mjs'
import { collectEnvironmentFingerprint, measureArmPerformanceIsolated } from './track-m-perf.mjs'
import { createB0Arm, evaluateArmOnCorpus } from './track-m-retrieval.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

export function aggregateSeedEvaluations(seedEvals) {
  const meanOf = (fn) =>
    seedEvals.length > 0
      ? Number((seedEvals.reduce((acc, e) => acc + fn(e), 0) / seedEvals.length).toFixed(6))
      : 0

  const promptBytesArr = seedEvals.map((e) => e.metrics.sessionStart.promptBytes)

  const allNonAbsent = seedEvals.flatMap((e) => e.perQuery.filter((q) => !q.absent))
  const allCjk = allNonAbsent.filter((q) => q.lang === 'zh' || q.lang === 'mixed')
  const allZh = allNonAbsent.filter((q) => q.lang === 'zh')
  const allExact = allNonAbsent.filter((q) => q.queryClass === 'Q-exact')
  const allSuper = allNonAbsent.filter((q) => q.queryClass === 'Q-super')
  const allAbsent = seedEvals.flatMap((e) => e.perQuery.filter((q) => q.absent))

  const byClassMap = new Map()
  for (const e of seedEvals) {
    for (const q of e.perQuery) {
      let bucket = byClassMap.get(q.queryClass)
      if (!bucket) {
        bucket = { count: 0, hit1: 0, hit5: 0 }
        byClassMap.set(q.queryClass, bucket)
      }
      bucket.count += 1
      if (q.hit1) {
        bucket.hit1 += 1
      }
      if (q.hit5) {
        bucket.hit5 += 1
      }
    }
  }

  const byClass = {}
  for (const [cls, b] of byClassMap) {
    byClass[cls] = {
      count: b.count,
      recallAt1: Number((b.hit1 / Math.max(1, b.count)).toFixed(6)),
      recallAt5: Number((b.hit5 / Math.max(1, b.count)).toFixed(6)),
      recallAt5Wilson95Pct: wilson95(b.hit5, b.count).pct
    }
  }

  const pooledRate = (numFn, denFn) => {
    const num = seedEvals.reduce((acc, e) => acc + numFn(e), 0)
    const den = seedEvals.reduce((acc, e) => acc + denFn(e), 0)
    return den > 0 ? Number((num / den).toFixed(6)) : null
  }

  return {
    seeds: seedEvals.map((e) => e.seed),
    corpusTreeShas: seedEvals.map((e) => e.corpusTreeSha),
    overallRecallAt1: meanOf((e) => e.metrics.overallRecallAt1),
    overallRecallAt5: meanOf((e) => e.metrics.overallRecallAt5),
    overallRecallAt5Wilson95Pct: wilson95(
      allNonAbsent.filter((q) => q.hit5).length,
      allNonAbsent.length
    ).pct,
    enRecallAt5: meanOf((e) => e.metrics.enRecallAt5),
    zhRecallAt5: meanOf((e) => e.metrics.zhRecallAt5),
    zhRecallAt5Wilson95Pct: wilson95(allZh.filter((q) => q.hit5).length, allZh.length).pct,
    mixedRecallAt5: meanOf((e) => e.metrics.mixedRecallAt5),
    cjkRecallAt5: meanOf((e) => e.metrics.cjkRecallAt5),
    cjkRecallAt5Wilson95Pct: wilson95(allCjk.filter((q) => q.hit5).length, allCjk.length).pct,
    exactSymbolHitAt1: meanOf((e) => e.metrics.exactSymbolHitAt1),
    exactSymbolHitAt1Wilson95Pct: wilson95(allExact.filter((q) => q.hit1).length, allExact.length)
      .pct,
    nearMissConfusionTop1: meanOf((e) => e.metrics.nearMissConfusionTop1),
    nearMissConfusionTop5: meanOf((e) => e.metrics.nearMissConfusionTop5),
    supersededRuleRejection: meanOf((e) => e.metrics.supersededRuleRejection),
    supersededRuleRejectionWilson95Pct: wilson95(
      allSuper.filter((q) => q.hit1 && !q.staleInTop1).length,
      allSuper.length
    ).pct,
    staleFactLeakTop1: meanOf((e) => e.metrics.staleFactLeakTop1),
    staleFactLeakTop5: meanOf((e) => e.metrics.staleFactLeakTop5),
    abstentionPrecision: meanOf((e) => e.metrics.abstentionPrecision),
    abstentionPrecisionWilson95Pct: wilson95(
      allAbsent.filter((q) => q.abstained).length,
      allAbsent.length
    ).pct,
    temporalAnchorableRecall: meanOf((e) => e.metrics.temporalAnchorableRecall),
    temporalWrongResolutions: seedEvals.reduce((a, e) => a + e.metrics.temporalWrongResolutions, 0),
    temporalAmbiguousUntouched: meanOf((e) => e.metrics.temporalAmbiguousUntouched),
    ownerRuleVisibility: {
      overall: pooledRate(
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.overall.visible,
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.overall.total
      ),
      en: pooledRate(
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.en.visible,
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.en.total
      ),
      zh: pooledRate(
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.zh.visible,
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.zh.total
      ),
      mixed: pooledRate(
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.mixed.visible,
        (e) => e.metrics.sessionStart.ownerRuleVisibility.counts.mixed.total
      )
    },
    legacyProtectionCoverage: {
      overall: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.overall.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.overall.total
      ),
      en: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.en.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.en.total
      ),
      zh: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.zh.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.zh.total
      ),
      mixed: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.mixed.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.mixed.total
      ),
      untypedEn: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedEn.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedEn.total
      ),
      untypedZh: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedZh.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedZh.total
      ),
      untypedMixed: pooledRate(
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedMixed.protected,
        (e) => e.metrics.sessionStart.legacyProtectionCoverage.counts.untypedMixed.total
      )
    },
    sessionStartStaleFactLeak: meanOf((e) => e.metrics.sessionStart.sessionStartStaleFactLeak),
    sessionStartBytes: {
      p50: Math.round(percentile(promptBytesArr, 50)),
      p95: Math.round(percentile(promptBytesArr, 95)),
      max: Math.max(...promptBytesArr)
    },
    byClass
  }
}

function pct(val) {
  if (val === null || val === undefined) {
    return 'N/A'
  }
  return `${(val * 100).toFixed(1)}%`
}

export function renderB0BaselineMarkdown(baselineReport) {
  const env = baselineReport.environment
  const g6 = baselineReport.g6
  const lines = [
    '# KP-Bench Track M (`Memory-Bench`) — Untouched `B0` Legacy Baseline Report',
    '',
    '## Environment & Reproducibility Fingerprint',
    '',
    `- **Git HEAD:** \`${env.gitHead}\``,
    `- **OS / Arch:** ${env.os} (${env.arch})`,
    `- **CPU / RAM:** ${env.cpuModel} (${env.cpuThreads} threads), ${env.memoryMiB} MiB RAM`,
    `- **Node / SQLite / ICU:** ${env.nodeVersion} / SQLite ${env.sqliteVersion} / ICU ${env.icuVersion}`,
    `- **Lexicon SHA-256:** \`${baselineReport.lexiconSha}\``,
    `- **Generator SHA-256:** \`${baselineReport.generatorSha}\``,
    `- **Recorded At:** ${env.recordedAt}`,
    '',
    '## 1. Retrieval, Supersession, Temporal & Abstention Scorecard (`B0`)',
    '',
    '| Split | Scale | Arm | Recall@1 | Recall@5 (95% CI) | CJK R@5 (ZH+Mix) | ZH R@5 | Exact-Sym Hit@1 | Near-Miss@1 | Super-Rej | Stale Leak@5 | Abstain Prec | Temp Recall |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
  ]

  for (const split of ['dev', 'test']) {
    for (const scale of ['S', 'M', 'L']) {
      for (const armId of ['B0-G-real', 'B0-G-oracle']) {
        const entry = baselineReport.splits[split][scale][armId]
        const r5Ci = `${pct(entry.overallRecallAt5)} [${entry.overallRecallAt5Wilson95Pct[0]}–${entry.overallRecallAt5Wilson95Pct[1]}%]`
        lines.push(
          `| ${split} | ${scale} | \`${armId}\` | ${pct(entry.overallRecallAt1)} | ${r5Ci} | ${pct(entry.cjkRecallAt5)} | ${pct(entry.zhRecallAt5)} | ${pct(entry.exactSymbolHitAt1)} | ${pct(entry.nearMissConfusionTop1)} | ${pct(entry.supersededRuleRejection)} | ${pct(entry.staleFactLeakTop5)} | ${pct(entry.abstentionPrecision)} | ${pct(entry.temporalAnchorableRecall)} |`
        )
      }
    }
  }

  lines.push(
    '',
    '## 2. Session-Start Visibility, Legacy Protection (F13) & Prompt Byte Budget (`B0`)',
    '',
    '| Split | Scale | Owner-Rule Vis (All) | Vis EN | Vis ZH | Vis Mixed | Legacy Prot (All) | Untyped EN Prot | Untyped ZH Prot | Session Stale Leak | Prompt Bytes p50 / p95 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
  )

  for (const split of ['dev', 'test']) {
    for (const scale of ['S', 'M', 'L']) {
      const e = baselineReport.splits[split][scale]['B0-G-real']
      lines.push(
        `| ${split} | ${scale} | ${pct(e.ownerRuleVisibility.overall)} | ${pct(e.ownerRuleVisibility.en)} | ${pct(e.ownerRuleVisibility.zh)} | ${pct(e.ownerRuleVisibility.mixed)} | ${pct(e.legacyProtectionCoverage.overall)} | ${pct(e.legacyProtectionCoverage.untypedEn)} | ${pct(e.legacyProtectionCoverage.untypedZh)} | ${pct(e.sessionStartStaleFactLeak)} | ${e.sessionStartBytes.p50.toLocaleString()} / ${e.sessionStartBytes.p95.toLocaleString()} B |`
      )
    }
  }

  lines.push(
    '',
    '## 3. Per-Query-Class Breakdown (`test` Split, Scale `L`, Seeds 101–105)',
    '',
    '| Query Class | `B0-G-real` R@1 | `B0-G-real` R@5 | `B0-G-oracle` R@1 | `B0-G-oracle` R@5 |',
    '|---|---:|---:|---:|---:|'
  )

  const testLReal = baselineReport.splits.test.L['B0-G-real'].byClass
  const testLOracle = baselineReport.splits.test.L['B0-G-oracle'].byClass
  for (const cls of [
    'Q-exact',
    'Q-lex',
    'Q-para',
    'Q-xs-shared',
    'Q-xs-pure',
    'Q-super',
    'Q-temporal',
    'Q-absent'
  ]) {
    const r = testLReal[cls] ?? { recallAt1: 0, recallAt5: 0 }
    const o = testLOracle[cls] ?? { recallAt1: 0, recallAt5: 0 }
    lines.push(
      `| \`${cls}\` | ${pct(r.recallAt1)} | ${pct(r.recallAt5)} | ${pct(o.recallAt1)} | ${pct(o.recallAt5)} |`
    )
  }

  lines.push(
    '',
    '## 4. Isolated-Process Performance (`B0` Real OS `find ... -exec grep`, 20 Warm-ups + 200 Timed Queries)',
    '',
    '| Scale | Arm | Valid | Session Bytes | Load p50 / p95 (ms) | Recall p50 / p95 (ms) | RSS Delta (MiB) | Index / Fold / Sync |',
    '|---|---|---|---:|---:|---:|---:|---|'
  )

  for (const scale of ['S', 'M', 'L']) {
    for (const armId of ['B0-G-real', 'B0-G-oracle']) {
      const p = baselineReport.perf[scale][armId]
      lines.push(
        `| ${scale} | \`${armId}\` | ${p.valid ? 'YES' : 'INVALID'} (discard ${pct(p.discardRate)}) | ${p.sessionStartBytes.toLocaleString()} B | ${p.sessionStartLoadP50Ms} / ${p.sessionStartLoadP95Ms} | ${p.recallLatencyP50Ms} / ${p.recallLatencyP95Ms} | ${p.rssDeltaMiB} | N/A (unindexed legacy grep) |`
      )
    }
  }

  lines.push(
    '',
    '## 5. G6 Simplicity & Code-Deletion Static Audit (`B0` Untouched Baseline)',
    '',
    '| Metric | Audited `B0` Baseline | Current Value | Stage 2 Target (`G6`) |',
    '|---|---:|---:|---|',
    `| Production Memory Files | ${g6.baselineFiles} | **${g6.currentFiles}** | Delete >= 30 legacy files (target ~7 files) |`,
    `| Production Memory LoC | ${g6.baselineLoc} | **${g6.currentLoc}** | Reduction >= 60% (target <= 1,800 LoC) |`,
    `| Net LoC Reduction | 0.00% | **${g6.netLocReductionPct}%** | >= 60.0% |`,
    `| Legacy Deletion Ledger Remaining | ${g6.legacyDeleteLedgerTotal} | **${g6.legacyFilesRemaining}** (${g6.legacyFilesDeleted} deleted) | >= 30 deleted (all 38 targeted) |`,
    `| Keyword-Guessing Regex Hits | > 0 | **${g6.keywordGuessingRegexCount}** | **0** |`,
    `| Dual Tidy-up / \`.knotport-memory-pilot\` Hits | > 0 | **${g6.dualTidyUpPilotCount}** | **0** |`,
    `| Adversarial Put-Back / Re-Add Guard Hits | > 0 | **${g6.adversarialPutBackCount}** | **0** |`,
    `| G6 Gate Status | FAIL (legacy baseline) | **${g6.pass ? 'PASS' : 'FAIL'}** | PASS |`,
    ''
  )

  return `${lines.join('\n')}\n`
}

export async function runB0BaselineSuite({
  devSeeds = [1, 2, 3, 4, 5],
  testSeeds = [101, 102, 103, 104, 105],
  scales = ['S', 'M', 'L'],
  timedPerfQueries = 200,
  outJsonPath = null,
  outMdPath = null,
  repoRoot = REPO_ROOT
} = {}) {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'kp-track-m-b0-'))
  try {
    const environment = await collectEnvironmentFingerprint(repoRoot)
    const arms = [
      createB0Arm({ mode: 'G-real', execMode: 'exact-line-scan', repoRoot }),
      createB0Arm({ mode: 'G-oracle', execMode: 'exact-line-scan', repoRoot })
    ]

    const splits = { dev: {}, test: {} }
    let lexiconSha = null
    let generatorSha = null
    const perfCorpusDirs = {}

    for (const [split, seeds] of [
      ['dev', devSeeds],
      ['test', testSeeds]
    ]) {
      for (const scale of scales) {
        splits[split][scale] = {}
        const evalsByArm = new Map(arms.map((a) => [a.id, []]))

        for (const seed of seeds) {
          const corpusDir = path.join(
            tmpRoot,
            `${String(split)}-${String(scale)}-seed-${String(seed)}`
          )
          const { manifest } = generateTrackMCorpus({ seed, scale, split, outDir: corpusDir })
          lexiconSha = manifest.lexiconSha
          generatorSha = manifest.generatorSha

          if (split === 'test' && seed === testSeeds[0]) {
            perfCorpusDirs[scale] = corpusDir
          }

          for (const arm of arms) {
            const evaluation = await evaluateArmOnCorpus({ corpusDir, arm, topK: 5 })
            evalsByArm.get(arm.id).push(evaluation)
          }
        }

        for (const arm of arms) {
          splits[split][scale][arm.id] = aggregateSeedEvaluations(evalsByArm.get(arm.id))
        }
      }
    }

    const perf = {}
    for (const scale of scales) {
      perf[scale] = {}
      const corpusDir = perfCorpusDirs[scale]
      for (const armName of ['B0-G-real', 'B0-G-oracle']) {
        perf[scale][armName] = measureArmPerformanceIsolated({
          corpusDir,
          armName,
          execMode: 'os-grep',
          warmupQueries: 20,
          timedQueries: timedPerfQueries
        })
      }
    }

    const g6 = runG6StaticAudit({ repoRoot })

    const report = {
      schemaVersion: 1,
      track: 'M',
      baselineArm: 'B0',
      lexiconSha,
      generatorSha,
      environment,
      splits,
      perf,
      g6
    }

    const markdown = renderB0BaselineMarkdown(report)

    if (outJsonPath) {
      mkdirSync(path.dirname(path.resolve(outJsonPath)), { recursive: true })
      writeFileSync(path.resolve(outJsonPath), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    }
    if (outMdPath) {
      mkdirSync(path.dirname(path.resolve(outMdPath)), { recursive: true })
      writeFileSync(path.resolve(outMdPath), markdown, 'utf8')
    }

    return { report, markdown }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }
}
