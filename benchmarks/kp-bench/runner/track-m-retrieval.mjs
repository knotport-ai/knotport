#!/usr/bin/env node
/**
 * KP-Bench Track M Retrieval & Prompt Visibility Evaluator.
 *
 * Exposes a pluggable arm interface (`B0-G-real`, `B0-G-oracle`, and Stage 2
 * `FP-Core` / `FP-Full` / diagnostic ablation adapters) evaluated under
 * identical per-query scoring and metrics.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  buildGOracleTerms,
  buildGRealTerms,
  createB0Arm,
  loadLegacyMemoryModules,
  runOsLegacyGrep
} from './track-m-b0-arm.mjs'

export { buildGOracleTerms, buildGRealTerms, createB0Arm, loadLegacyMemoryModules, runOsLegacyGrep }

export function loadCorpusFromDir(corpusDir) {
  const manifest = JSON.parse(readFileSync(path.join(corpusDir, 'manifest.json'), 'utf8'))
  const readJsonl = (file) =>
    readFileSync(path.join(corpusDir, file), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line))
  return {
    manifest,
    facts: readJsonl('facts.jsonl'),
    qrels: readJsonl('qrels.jsonl')
  }
}

/**
 * Evaluate one arm adapter against a generated Track M corpus directory.
 * Returns both aggregated summary metrics and per-query binary outcomes
 * (required for paired bootstrap and exact McNemar comparisons).
 */
export async function evaluateArmOnCorpus({ corpusDir, arm, topK = 5 }) {
  const { manifest, facts, qrels } = loadCorpusFromDir(corpusDir)
  const ctx = await arm.prepare(corpusDir, manifest, facts)
  try {
    const sessionStart = arm.loadSessionStart(ctx)
    const perQuery = []

    const initBucket = () => ({ count: 0, hit1: 0, hit5: 0 })
    const byClass = {}
    const byLang = { en: initBucket(), zh: initBucket(), mixed: initBucket(), cjk: initBucket() }

    let nonAbsentCount = 0
    let overallHit1 = 0
    let overallHit5 = 0

    let exactCount = 0
    let exactHit1 = 0
    let exactNearMissTop1 = 0
    let exactNearMissTop5 = 0

    let superCount = 0
    let superRejected = 0
    let superStaleTop1 = 0
    let superStaleTop5 = 0

    let absentCount = 0
    let absentCorrect = 0

    let temporalAnchorableCount = 0
    let temporalAnchorableCorrect = 0
    let temporalWrongResolutions = 0
    let temporalAmbiguousCount = 0
    let temporalAmbiguousUntouched = 0

    for (const q of qrels) {
      const hits = arm.search(ctx, q, topK)
      const hitIds = hits.map((h) => h.id)
      const relSet = new Set(q.relevantIds)
      const staleSet = new Set(q.staleIds)
      const nearMissSet = new Set(q.nearMissIds)

      const hit1 = hitIds.length > 0 && relSet.has(hitIds[0])
      const hit5 = hitIds.some((id) => relSet.has(id))

      if (!byClass[q.queryClass]) {
        byClass[q.queryClass] = initBucket()
      }

      if (q.absent) {
        absentCount += 1
        const abstained = hitIds.length === 0
        if (abstained) {
          absentCorrect += 1
        }
        byClass[q.queryClass].count += 1
        if (abstained) {
          byClass[q.queryClass].hit1 += 1
          byClass[q.queryClass].hit5 += 1
        }
        perQuery.push({
          queryId: q.queryId,
          queryClass: q.queryClass,
          lang: q.lang,
          absent: true,
          abstained,
          hit1: abstained,
          hit5: abstained
        })
        continue
      }

      nonAbsentCount += 1
      if (hit1) {
        overallHit1 += 1
      }
      if (hit5) {
        overallHit5 += 1
      }

      byClass[q.queryClass].count += 1
      if (hit1) {
        byClass[q.queryClass].hit1 += 1
      }
      if (hit5) {
        byClass[q.queryClass].hit5 += 1
      }

      byLang[q.lang].count += 1
      if (hit1) {
        byLang[q.lang].hit1 += 1
      }
      if (hit5) {
        byLang[q.lang].hit5 += 1
      }

      if (q.lang === 'zh' || q.lang === 'mixed') {
        byLang.cjk.count += 1
        if (hit1) {
          byLang.cjk.hit1 += 1
        }
        if (hit5) {
          byLang.cjk.hit5 += 1
        }
      }

      if (q.queryClass === 'Q-exact') {
        exactCount += 1
        if (hit1) {
          exactHit1 += 1
        }
        if (hitIds.length > 0 && nearMissSet.has(hitIds[0])) {
          exactNearMissTop1 += 1
        }
        if (hitIds.some((id) => nearMissSet.has(id))) {
          exactNearMissTop5 += 1
        }
      }

      if (q.queryClass === 'Q-super') {
        superCount += 1
        const staleInTop1 = hitIds.length > 0 && staleSet.has(hitIds[0])
        const staleInTop5 = hitIds.some((id) => staleSet.has(id))
        if (hit1 && !staleInTop1) {
          superRejected += 1
        }
        if (staleInTop1) {
          superStaleTop1 += 1
        }
        if (staleInTop5) {
          superStaleTop5 += 1
        }
      }

      let temporalResult = null
      if (q.queryClass === 'Q-temporal') {
        temporalResult = arm.resolveTemporal(ctx, q, hits)
        if (q.anchorable) {
          temporalAnchorableCount += 1
          if (temporalResult.resolvedIsoDate === q.expectedIsoDate) {
            temporalAnchorableCorrect += 1
          } else if (temporalResult.resolvedIsoDate !== null) {
            temporalWrongResolutions += 1
          }
        } else {
          temporalAmbiguousCount += 1
          if (temporalResult.resolvedIsoDate === null) {
            temporalAmbiguousUntouched += 1
          } else {
            temporalWrongResolutions += 1
          }
        }
      }

      perQuery.push({
        queryId: q.queryId,
        queryClass: q.queryClass,
        lang: q.lang,
        absent: false,
        hit1,
        hit5,
        staleInTop1:
          q.queryClass === 'Q-super' ? hitIds.length > 0 && staleSet.has(hitIds[0]) : false,
        staleInTop5: q.queryClass === 'Q-super' ? hitIds.some((id) => staleSet.has(id)) : false,
        nearMissInTop1:
          q.queryClass === 'Q-exact' ? hitIds.length > 0 && nearMissSet.has(hitIds[0]) : false,
        temporalResolved: temporalResult?.resolvedIsoDate ?? null
      })
    }

    const rate = (n, d) => (d > 0 ? n / d : 0)
    const summarizeBucket = (b) => ({
      count: b.count,
      recallAt1: rate(b.hit1, b.count),
      recallAt5: rate(b.hit5, b.count)
    })

    const byClassSummary = {}
    for (const [cls, b] of Object.entries(byClass)) {
      byClassSummary[cls] = summarizeBucket(b)
    }

    return {
      armId: arm.id,
      seed: manifest.seed,
      scale: manifest.scale,
      split: manifest.split,
      corpusTreeSha: manifest.corpusTreeSha,
      metrics: {
        overallRecallAt1: rate(overallHit1, nonAbsentCount),
        overallRecallAt5: rate(overallHit5, nonAbsentCount),
        zhRecallAt1: rate(byLang.zh.hit1, byLang.zh.count),
        zhRecallAt5: rate(byLang.zh.hit5, byLang.zh.count),
        cjkRecallAt1: rate(byLang.cjk.hit1, byLang.cjk.count),
        cjkRecallAt5: rate(byLang.cjk.hit5, byLang.cjk.count),
        enRecallAt5: rate(byLang.en.hit5, byLang.en.count),
        mixedRecallAt5: rate(byLang.mixed.hit5, byLang.mixed.count),
        exactSymbolHitAt1: rate(exactHit1, exactCount),
        nearMissConfusionTop1: rate(exactNearMissTop1, exactCount),
        nearMissConfusionTop5: rate(exactNearMissTop5, exactCount),
        supersededRuleRejection: rate(superRejected, superCount),
        staleFactLeakTop1: rate(superStaleTop1, superCount),
        staleFactLeakTop5: rate(superStaleTop5, superCount),
        abstentionPrecision: rate(absentCorrect, absentCount),
        temporalAnchorableRecall: rate(temporalAnchorableCorrect, temporalAnchorableCount),
        temporalWrongResolutions,
        temporalAmbiguousUntouched:
          temporalAmbiguousCount > 0 ? rate(temporalAmbiguousUntouched, temporalAmbiguousCount) : 1,
        sessionStart
      },
      byClass: byClassSummary,
      byLang: {
        en: summarizeBucket(byLang.en),
        zh: summarizeBucket(byLang.zh),
        mixed: summarizeBucket(byLang.mixed),
        cjk: summarizeBucket(byLang.cjk)
      },
      perQuery
    }
  } finally {
    arm.teardown(ctx)
  }
}
