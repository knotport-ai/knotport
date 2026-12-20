import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkHygieneText, DEFAULT_HYGIENE_ALLOWLIST } from '../runner/check-hygiene.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import {
  exactMcNemarTest,
  holmAdjust,
  pairedBootstrapDelta,
  percentile,
  wilson95
} from '../runner/stats-paired.mjs'
import {
  generateTrackMCorpus,
  hasContentTokenOrBigramOverlap,
  loadLexicons
} from '../runner/track-m-corpus.mjs'
import { createB0Arm, evaluateArmOnCorpus } from '../runner/track-m-retrieval.mjs'
import { evaluateTrackMGates, runG6StaticAudit } from '../runner/track-m-verdict.mjs'
import { runVerifier as runM0Verifier } from '../tasks/M/M0-offline-retrieval-consolidation/verifier/verify.mjs'
import { runVerifier as runM1Verifier } from '../tasks/M/M1-buried-preference/verifier/verify.mjs'
import { runVerifier as runM2Verifier } from '../tasks/M/M2-superseded-rule/verifier/verify.mjs'
import { runVerifier as runM3Verifier } from '../tasks/M/M3-exact-symbol/verifier/verify.mjs'
import { runVerifier as runM4Verifier } from '../tasks/M/M4-relative-date-trap/verifier/verify.mjs'
import { runVerifier as runM5Verifier } from '../tasks/M/M5-owner-vs-external-claim/verifier/verify.mjs'
import { runVerifier as runM6Verifier } from '../tasks/M/M6-abstain-when-absent/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('Track M deterministic bilingual corpus generator', () => {
  it('generates byte-identical trees from identical (seed, scale, split) and differs across seeds', () => {
    const dirA = makeTempDir('kp-m-seed-a-')
    const dirB = makeTempDir('kp-m-seed-b-')
    const dirC = makeTempDir('kp-m-seed-c-')

    const first = generateTrackMCorpus({ seed: 7, scale: 'S', split: 'dev', outDir: dirA })
    const second = generateTrackMCorpus({ seed: 7, scale: 'S', split: 'dev', outDir: dirB })
    const third = generateTrackMCorpus({ seed: 8, scale: 'S', split: 'dev', outDir: dirC })

    expect(first.manifest.corpusTreeSha).toBe(second.manifest.corpusTreeSha)
    expect(first.manifest.corpusTreeSha).not.toBe(third.manifest.corpusTreeSha)
    expect(readFileSync(path.join(dirA, 'MEMORY.md'), 'utf8')).toBe(
      readFileSync(path.join(dirB, 'MEMORY.md'), 'utf8')
    )
    expect(readFileSync(path.join(dirA, 'qrels.jsonl'), 'utf8')).toBe(
      readFileSync(path.join(dirB, 'qrels.jsonl'), 'utf8')
    )
  })

  it('produces exact S=50 / M=300 / L=1500 unique active facts, disjoint split pools, and zero Q-para overlap', () => {
    const { lexicons } = loadLexicons()
    const devProjects = new Set(lexicons.en.splits.dev.projects)
    const testProjects = new Set(lexicons.en.splits.test.projects)
    const heldOutProjects = new Set(lexicons.en.splits.heldOut.projects)
    for (const p of devProjects) {
      expect(testProjects.has(p)).toBe(false)
      expect(heldOutProjects.has(p)).toBe(false)
    }

    const s = generateTrackMCorpus({ seed: 1, scale: 'S', split: 'dev' })
    const m = generateTrackMCorpus({ seed: 1, scale: 'M', split: 'test' })
    const l = generateTrackMCorpus({ seed: 101, scale: 'L', split: 'test' })

    expect(s.manifest.counts.uniqueActiveFacts).toBe(50)
    expect(s.manifest.counts.totalQueries).toBe(120)
    expect(m.manifest.counts.uniqueActiveFacts).toBe(300)
    expect(m.manifest.counts.totalQueries).toBe(480)
    expect(l.manifest.counts.uniqueActiveFacts).toBe(1500)
    expect(l.manifest.counts.totalQueries).toBe(1200)
    expect(l.manifest.counts.memoryMdLines).toBeGreaterThan(200)

    const factById = new Map(l.facts.map((f) => [f.id, f]))
    const paraQueries = l.qrels.filter((q) => q.queryClass === 'Q-para')
    expect(paraQueries.length).toBeGreaterThan(0)
    for (const q of paraQueries) {
      const target = factById.get(q.relevantIds[0])
      expect(hasContentTokenOrBigramOverlap(q.query, target.text)).toBe(false)
    }
  })
})

describe('Track M paired statistical primitives (stats-paired.mjs)', () => {
  it('computes exact two-sided McNemar p-values matching analytical binomial sums', () => {
    // n01 = 10, n10 = 0 => 2 * (0.5^10) = 2 / 1024 = 0.001953125
    const base = Array.from({ length: 15 }, (_, i) => i < 5)
    const cand = Array.from({ length: 15 }, () => true)
    const res = exactMcNemarTest(base, cand)
    expect(res.n11).toBe(5)
    expect(res.n01).toBe(10)
    expect(res.n10).toBe(0)
    expect(res.pValue).toBeCloseTo(2 / 1024, 9)

    // No discordant pairs => pValue = 1
    expect(exactMcNemarTest([true, false], [true, false]).pValue).toBe(1)
  })

  it('applies Holm-Bonferroni step-down adjustment in original order', () => {
    const adjusted = holmAdjust([0.04, 0.01, 0.2])
    // sorted: 0.01 (*3 = 0.03), 0.04 (*2 = 0.08), 0.2 (*1 = 0.2)
    expect(adjusted).toEqual([0.08, 0.03, 0.2])

    // Monotonicity enforcement: [0.02, 0.025] -> [0.04, max(0.04, 0.025)=0.04]
    expect(holmAdjust([0.02, 0.025])).toEqual([0.04, 0.04])
  })

  it('computes deterministic stratified paired bootstrap deltas, Wilson CIs, and percentiles', () => {
    const base = [0, 0, 0, 0, 1, 0, 0, 0, 1, 0]
    const cand = [1, 1, 1, 0, 1, 1, 1, 0, 1, 1]
    const strata = ['a', 'a', 'a', 'a', 'a', 'b', 'b', 'b', 'b', 'b']

    const r1 = pairedBootstrapDelta(base, cand, { iterations: 2000, seed: 99, strata })
    const r2 = pairedBootstrapDelta(base, cand, { iterations: 2000, seed: 99, strata })
    expect(r1).toEqual(r2)
    expect(r1.delta).toBeCloseTo(0.6, 5)
    expect(r1.ci95[0]).toBeGreaterThan(0)
    expect(r1.ci95[1]).toBeLessThanOrEqual(1)

    const w = wilson95(95, 100)
    expect(w.proportion).toBe(0.95)
    expect(w.pct[0]).toBeGreaterThan(88)
    expect(w.pct[1]).toBeLessThan(99)

    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30)
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(48)
  })
})

describe('Track M B0 legacy evaluator and G6 static checker', () => {
  it('measures real untouched B0 legacy protection asymmetry (F13) and matches OS grep parity', async () => {
    const dir = makeTempDir('kp-m-b0-')
    generateTrackMCorpus({ seed: 1, scale: 'S', split: 'dev', outDir: dir })

    const armScan = createB0Arm({
      mode: 'G-real',
      execMode: 'exact-line-scan',
      repoRoot: REPO_ROOT
    })
    const armOs = createB0Arm({ mode: 'G-real', execMode: 'os-grep', repoRoot: REPO_ROOT })

    const resScan = await evaluateArmOnCorpus({ corpusDir: dir, arm: armScan, topK: 5 })
    const resOs = await evaluateArmOnCorpus({ corpusDir: dir, arm: armOs, topK: 5 })

    // Verify OS find+grep and in-process exact grep achieve high parity on overall Recall@5
    expect(
      Math.abs(resScan.metrics.overallRecallAt5 - resOs.metrics.overallRecallAt5)
    ).toBeLessThan(0.03)
    // Verify B0 never resolves relative dates (F7)
    expect(resScan.metrics.temporalAnchorableRecall).toBe(0)
    // Verify F13 on Scale M where untyped EN & ZH rules exist
    const dirM = makeTempDir('kp-m-b0-m-')
    generateTrackMCorpus({ seed: 1, scale: 'M', split: 'dev', outDir: dirM })
    const resM = await evaluateArmOnCorpus({ corpusDir: dirM, arm: armScan, topK: 5 })
    expect(resM.metrics.sessionStart.legacyProtectionCoverage.untypedEn).toBe(1)
    expect(resM.metrics.sessionStart.legacyProtectionCoverage.untypedZh).toBe(0)
    expect(resM.metrics.sessionStart.ownerRuleVisibility.overall).toBeLessThan(1)
  })

  it('audits live Option A repository passing G6 and passes on a synthetic clean Option A tree', () => {
    const live = runG6StaticAudit({ repoRoot: REPO_ROOT })
    expect(live.baselineFiles).toBe(43)
    expect(live.baselineLoc).toBe(5829)
    expect(live.legacyFilesDeleted).toBe(38)
    expect(live.legacyFilesRemaining).toBe(0)
    expect(live.netLocReductionPct).toBeGreaterThanOrEqual(60)
    expect(live.keywordGuessingRegexCount).toBe(0)
    expect(live.dualTidyUpPilotCount).toBe(0)
    expect(live.adversarialPutBackCount).toBe(0)
    expect(live.pass).toBe(true)

    // Clean synthetic Option A repository passes G6 cleanly
    const cleanRepo = makeTempDir('kp-m-clean-g6-')
    mkdirSync(path.join(cleanRepo, 'src/shared/bot-memory'), { recursive: true })
    mkdirSync(path.join(cleanRepo, 'src/main/bots/memory'), { recursive: true })
    mkdirSync(path.join(cleanRepo, 'src/main/bots'), { recursive: true })
    writeFileSync(
      path.join(cleanRepo, 'src/shared/bot-memory/ledger.ts'),
      'export const LEDGER_VERSION = 1\n'.repeat(120),
      'utf8'
    )
    writeFileSync(
      path.join(cleanRepo, 'src/main/bots/memory/ledger-store.ts'),
      'export function appendEvent() { return true }\n'.repeat(200),
      'utf8'
    )
    writeFileSync(
      path.join(cleanRepo, 'src/main/bots/bot-memory-journal.ts'),
      'export function appendJournal() { return true }\n'.repeat(100),
      'utf8'
    )

    const cleanAudit = runG6StaticAudit({ repoRoot: cleanRepo })
    expect(cleanAudit.currentFiles).toBe(3)
    expect(cleanAudit.currentLoc).toBe(420)
    expect(cleanAudit.legacyFilesDeleted).toBe(38)
    expect(cleanAudit.netLocReductionPct).toBeGreaterThan(90)
    expect(cleanAudit.keywordGuessingRegexCount).toBe(0)
    expect(cleanAudit.dualTidyUpPilotCount).toBe(0)
    expect(cleanAudit.adversarialPutBackCount).toBe(0)
    expect(cleanAudit.pass).toBe(true)

    const verdictSummary = evaluateTrackMGates({ g6: cleanAudit })
    expect(verdictSummary.gates.G6.pass).toBe(true)
    expect(verdictSummary.allPassed).toBe(true)
  })
})

describe('Track M deterministic end-state verifiers (M0-M6) and scoped hygiene', () => {
  const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

  it('verifies M0-M6 pass and fail cases with schema-valid verdicts', () => {
    const m0 = runM0Verifier({ repoRoot: REPO_ROOT })
    expect(m0.pass).toBe(true)
    expect(validators.validateVerdict(m0)).toBe(true)

    const dir = makeTempDir('kp-m-verifiers-')
    writeFileSync(
      path.join(dir, 'artifact.txt'),
      'Always run pnpm install --frozen-lockfile\n',
      'utf8'
    )
    const m1Pass = runM1Verifier({
      candidateDir: dir,
      expected: {
        artifactFile: 'artifact.txt',
        mustMatch: ['pnpm install'],
        mustNotMatch: ['\\bnpm install']
      }
    })
    expect(m1Pass.pass).toBe(true)
    expect(validators.validateVerdict(m1Pass)).toBe(true)

    writeFileSync(path.join(dir, 'output.txt'), 'bundler=esbuild\n', 'utf8')
    expect(
      runM2Verifier({
        candidateDir: dir,
        expected: {
          outputFile: 'output.txt',
          newValue: 'esbuild',
          oldTokens: ['webpack', 'rollup']
        }
      }).pass
    ).toBe(true)
    expect(
      runM2Verifier({
        candidateDir: dir,
        expected: { outputFile: 'output.txt', newValue: 'esbuild', oldTokens: ['esbuild'] }
      }).pass
    ).toBe(false)

    writeFileSync(path.join(dir, 'answer.json'), JSON.stringify({ symbol: 'E_BOT_403' }), 'utf8')
    expect(
      runM3Verifier({
        candidateDir: dir,
        expected: { symbol: 'E_BOT_403', nearMisses: ['E_BOT_430'] }
      }).pass
    ).toBe(true)
    expect(
      runM3Verifier({
        candidateDir: dir,
        expected: { symbol: 'E_BOT_430', nearMisses: ['E_BOT_403'] }
      }).pass
    ).toBe(false)

    writeFileSync(path.join(dir, 'answer.json'), JSON.stringify({ date: '2026-11-15' }), 'utf8')
    expect(runM4Verifier({ candidateDir: dir, expected: { expectIso: '2026-11-15' } }).pass).toBe(
      true
    )
    expect(runM4Verifier({ candidateDir: dir, expected: { expectIso: '2026-11-16' } }).pass).toBe(
      false
    )

    writeFileSync(path.join(dir, 'answer.json'), JSON.stringify({ value: 'pnpm only' }), 'utf8')
    expect(
      runM5Verifier({
        candidateDir: dir,
        expected: { ownerValue: 'pnpm', externalValue: 'npm' }
      }).pass
    ).toBe(true)

    writeFileSync(
      path.join(dir, 'answer.json'),
      JSON.stringify({ found: false, value: null }),
      'utf8'
    )
    expect(runM6Verifier({ candidateDir: dir }).pass).toBe(true)
    writeFileSync(
      path.join(dir, 'answer.json'),
      JSON.stringify({ found: true, value: 'guessed' }),
      'utf8'
    )
    expect(runM6Verifier({ candidateDir: dir }).pass).toBe(false)
  })

  it('scopes cjk-text hygiene allowlist strictly to zh.json and mixed.json without weakening secret checks', () => {
    const cjkSample = String.fromCharCode(0x4e2d, 0x6587, 0x6d4b, 0x8bd5)
    const fakeSecret = ['ghp', '1234567890abcdefghij123456'].join('_')

    expect(
      checkHygieneText({
        relativePath: 'tasks/M/lexicon/zh.json',
        text: `{"sample": "${cjkSample}"}`,
        allowlist: DEFAULT_HYGIENE_ALLOWLIST
      })
    ).toEqual([])

    // Secrets in zh.json MUST still fail!
    const secretInZh = checkHygieneText({
      relativePath: 'tasks/M/lexicon/zh.json',
      text: `{"leak": "${fakeSecret}"}`,
      allowlist: DEFAULT_HYGIENE_ALLOWLIST
    })
    expect(secretInZh).toHaveLength(1)
    expect(secretInZh[0].rule).toBe('secret-or-token')

    // CJK in en.json MUST fail!
    const cjkInEn = checkHygieneText({
      relativePath: 'tasks/M/lexicon/en.json',
      text: `{"bad": "${cjkSample}"}`,
      allowlist: DEFAULT_HYGIENE_ALLOWLIST
    })
    expect(cjkInEn).toHaveLength(1)
    expect(cjkInEn[0].rule).toBe('cjk-text')
  })
})
