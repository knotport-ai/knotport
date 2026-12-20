import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildScorecardArmEntry } from '../runner/arms.mjs'
import { countHumanInterventions, normalizeDispatchUsage } from '../runner/dispatch-usage.mjs'
import {
  buildStandInEvalInvocation,
  scanOrchestrationScenarioCatalog
} from '../runner/eval-host-bridge.mjs'
import { computePairwiseComparisons } from '../runner/pairwise-comparison.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { aggregateScorecard, loadPriceTable, wilson95 } from '../runner/scorecard.mjs'
import {
  assertLiveTrackBAllowed,
  buildSeededArmSchedule,
  loadAblationManifest,
  parseArmList,
  parseTargetList,
  runTrackB,
  runTrackBLive,
  selectLiveTrackBTasks
} from '../runner/track-b.mjs'
import { computeEvalGradingSha, resolveTaskVerifierSha } from '../runner/track-b-trials.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const VALID_SHA64 = 'c'.repeat(64)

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

describe('KP-Bench Track B ablation runner', () => {
  it('runs --track B --stub --k 3 --seed 42 end to end and emits schema-valid JSON and Markdown', () => {
    const outDir = makeTempDir('kp-track-b-cli-')
    const stdout = execFileSync(
      process.execPath,
      [
        RUN_SCRIPT,
        '--track',
        'B',
        '--stub',
        '--k',
        '3',
        '--seed',
        '42',
        '--bench-sha',
        'abcdef1',
        '--harness-sha',
        '1234567',
        '--out',
        outDir
      ],
      { encoding: 'utf8' }
    )
    expect(stdout).toContain('Track B completed')
    expect(stdout).toContain('unpublishable=true')

    const scorecard = JSON.parse(readFileSync(path.join(outDir, 'scorecard.json'), 'utf8'))
    const markdown = readFileSync(path.join(outDir, 'scorecard.md'), 'utf8')
    const schedule = JSON.parse(readFileSync(path.join(outDir, 'schedule.json'), 'utf8'))

    expect(validators.validateScorecard(scorecard)).toBe(true)
    expect(scorecard.unpublishable).toBe(true)
    expect(scorecard.unpublishableReasons).toContain('Dry-run executed with --stub agent')
    expect(scorecard.run.k).toBe(3)
    expect(scorecard.run.seed).toBe('42')
    expect(scorecard.arms).toHaveLength(5)
    expect(scorecard.aggregates.byArm.bare.cacheHitRate).toBeNull()
    expect(scorecard.aggregates.pairwise.length).toBeGreaterThan(0)
    expect(schedule.schedule).toHaveLength(7 * 5 * 3)

    expect(markdown).toContain('## Pairwise Arm Comparison')
    expect(markdown).toContain('full-current -> frontier-native')
  })

  it('produces deterministic counterbalanced arm schedules from identical seeds', () => {
    const tasks = [
      { id: 'T1', kind: 'orchestration-eval', track: 'B', scenarioId: 'linear-issue' },
      { id: 'T2', kind: 'orchestration-eval', track: 'B', scenarioId: 'status' }
    ]

    const twoArmA = buildSeededArmSchedule({
      tasks,
      arms: ['full-current', 'frontier-native'],
      k: 4,
      seed: 'seed-99',
      model: 'claude-opus-5-5'
    })
    const twoArmB = buildSeededArmSchedule({
      tasks,
      arms: ['full-current', 'frontier-native'],
      k: 4,
      seed: 'seed-99',
      model: 'claude-opus-5-5'
    })
    expect(twoArmA).toEqual(twoArmB)

    // Counterbalanced 2-arm schedule alternates pair order on odd vs even trials.
    const t1Trial1 = twoArmA
      .filter((step) => step.taskId === 'T1' && step.trial === 1)
      .map((s) => s.arm)
    const t1Trial2 = twoArmA
      .filter((step) => step.taskId === 'T1' && step.trial === 2)
      .map((s) => s.arm)
    expect(t1Trial2).toEqual(t1Trial1.toReversed())

    const fiveArmRun1 = runTrackB({ seed: '42', k: 3, stub: true })
    const fiveArmRun2 = runTrackB({ seed: '42', k: 3, stub: true })
    expect(fiveArmRun1.schedule).toEqual(fiveArmRun2.schedule)
  })

  it('normalizes per-dispatch token usage and yields null cacheHitRate when fields are unreported', () => {
    const reported = normalizeDispatchUsage({
      input: 10_000,
      output: 2_000,
      cached: 30_000,
      cache_write: 1_000,
      reports: 2,
      sources: ['claude'],
      unreported_fields: [],
      updated_at: '2026-12-18T12:00:00Z',
      sessions: 1
    })
    expect(reported.cacheReported).toBe(true)
    expect(reported.cacheHitRate).toBe(0.75)
    expect(reported.unreportedFields).toEqual([])

    const unreported = normalizeDispatchUsage({
      input: 10_000,
      output: 2_000,
      cached: null,
      cache_write: null,
      reports: 1,
      sources: ['codex'],
      unreported_fields: ['cached', 'cache_write'],
      updated_at: '2026-12-18T12:00:00Z',
      sessions: 1
    })
    expect(unreported.cacheReported).toBe(false)
    expect(unreported.cacheHitRate).toBeNull()
    expect(unreported.unreportedFields).toEqual(['cache_write', 'cached'])

    expect(countHumanInterventions({ ask: 2, escalation: 1, decision_gate: 1 }, 1)).toBe(5)

    const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
    const scorecard = aggregateScorecard({
      benchSha: 'abcdef1',
      harnessSha: '1234567',
      priceTable,
      arms: [
        buildScorecardArmEntry({
          id: 'bare',
          model: 'gpt-6',
          agent: 'codex',
          agentVersion: '1.0.0'
        })
      ],
      verdicts: [
        {
          taskId: 'B1.1-linear-issue',
          arm: 'bare',
          verifierSha: VALID_SHA64,
          pass: true,
          durationMs: 1200,
          usage: {
            input: 10_000,
            output: 2_000,
            cached: null,
            cache_write: null,
            reports: 1,
            sources: ['codex'],
            unreported_fields: ['cached', 'cache_write'],
            updated_at: '2026-12-18T12:00:00Z',
            sessions: 1
          }
        }
      ]
    })

    expect(validators.validateScorecard(scorecard)).toBe(true)
    expect(scorecard.aggregates.byArm.bare.cacheHitRate).toBeNull()
    expect(Number.isNaN(scorecard.aggregates.byArm.bare.cacheHitRate)).toBe(false)
  })

  it('enforces pairwise improvement criteria and unpublishable pin guardrails', () => {
    const makeResult = (taskId, arm, passPow3, usd) => ({
      taskId,
      arm,
      passPow3,
      passAt1: passPow3 ? 1 : 0,
      wilson95: wilson95(passPow3 ? 3 : 0, 3),
      trials: [
        { pass: passPow3, usd },
        { pass: passPow3, usd },
        { pass: passPow3, usd }
      ]
    })

    const results = [
      // Baseline passes 2/2 at $1/trial
      makeResult('T1', 'full-current', true, 1),
      makeResult('T2', 'full-current', true, 1),
      // frontier-native passes 2/2 at $0.60/trial (-40% cost, non-lower Pass^3 -> YES)
      makeResult('T1', 'frontier-native', true, 0.6),
      makeResult('T2', 'frontier-native', true, 0.6),
      // bare passes 1/2 at $0.50/trial (cheaper per trial, but lower Pass^3 -> NO)
      makeResult('T1', 'bare', true, 0.5),
      makeResult('T2', 'bare', false, 0.5)
    ]

    const pairwise = computePairwiseComparisons(results, wilson95, { baselineArm: 'full-current' })
    const frontierRow = pairwise.find((row) => row.candidateArm === 'frontier-native')
    const bareRow = pairwise.find((row) => row.candidateArm === 'bare')

    expect(frontierRow.costDeltaPct).toBe(-40)
    expect(frontierRow.nonInferior).toBe(true)
    expect(frontierRow.costRatio.geometricMean).toBeCloseTo(0.6, 6)
    expect(frontierRow.cheaper).toBe(true)
    expect(frontierRow.meetsImprovementCriteria).toBe(true)
    expect(frontierRow.decisionBasis).toBe('non-inferior-and-cheaper')

    expect(bareRow.candidatePassPow3Rate).toBeLessThan(bareRow.baselinePassPow3Rate)
    expect(bareRow.nonInferior).toBe(false)
    expect(bareRow.meetsImprovementCriteria).toBe(false)
    expect(bareRow.decisionBasis).toBe('none')

    // Multi-model scorecards pair each arm strictly against its own model's baseline.
    expect(parseTargetList('claude:claude-opus-5-5,antigravity:gemini-4-neon-medium')).toEqual([
      { agent: 'claude', model: 'claude-opus-5-5' },
      { agent: 'antigravity', model: 'gemini-4-neon-medium' }
    ])
    expect(() => parseTargetList('invalid-target')).toThrow(/Invalid --targets/)

    const multiModelResults = [
      { ...makeResult('T1', 'full-current@claude-opus-5-5', true, 1), model: 'claude-opus-5-5' },
      {
        ...makeResult('T1', 'frontier-native@claude-opus-5-5', true, 0.7),
        model: 'claude-opus-5-5'
      },
      {
        ...makeResult('T1', 'full-current@gemini-4-neon-medium', true, 0.2),
        model: 'gemini-4-neon-medium'
      },
      {
        ...makeResult('T1', 'frontier-native@gemini-4-neon-medium', true, 0.14),
        model: 'gemini-4-neon-medium'
      }
    ]
    const multiPairwise = computePairwiseComparisons(multiModelResults, wilson95)
    expect(multiPairwise).toHaveLength(2)
    expect(multiPairwise.map((row) => `${row.baselineArm}->${row.candidateArm}`)).toEqual([
      'full-current@claude-opus-5-5->frontier-native@claude-opus-5-5',
      'full-current@gemini-4-neon-medium->frontier-native@gemini-4-neon-medium'
    ])
  })

  it('bridges to Knotport orchestration scenarios, enforces heldOut exclusion, and validates suite', () => {
    const catalog = scanOrchestrationScenarioCatalog()
    expect(catalog.get('linear-issue')?.heldOut).toBe(false)
    expect(catalog.get('ideal-01-lookup')?.heldOut).toBe(true)

    const invocation = buildStandInEvalInvocation({
      scenarioId: 'linear-issue',
      armId: 'frontier-native',
      agent: 'claude',
      model: 'claude-opus-5-5'
    })
    expect(invocation.command).toBe('pnpm')
    expect(invocation.args).toEqual(['run', 'eval:bot-orchestration'])
    expect(invocation.env.KNOTPORT_BOT_EVAL_ONLY).toBe('linear-issue')
    expect(invocation.env.KNOTPORT_HARNESS_PROFILE).toBe('frontier-native')
    expect(invocation.env.KNOTPORT_BOT_EVAL_ARM).toBe('frontier-native')

    // Reject a Track B manifest that sneaks a heldOut scenario into tuning.
    const badManifestDir = makeTempDir('kp-bad-manifest-')
    const badManifestPath = path.join(badManifestDir, 'bad.yaml')
    writeFileSync(
      badManifestPath,
      [
        'schemaVersion: 1',
        'id: B9.9-bad-heldout',
        'track: B',
        'title: Manifest violating heldOut exclusion',
        'excludeHeldOut: true',
        'defaultArms: [full-current, frontier-native]',
        'defaultK: 3',
        'tasks:',
        '  - id: B9.9-ideal',
        '    kind: orchestration-eval',
        '    scenarioId: ideal-01-lookup'
      ].join('\n'),
      'utf8'
    )
    expect(() => loadAblationManifest(badManifestPath)).toThrow(/heldOut scenario/)

    const validateOut = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    expect(validateOut).toContain('PASS  B1.0-unhobbling-smoke')
    expect(validateOut).toContain('PASS  C1.0-smoke')
    expect(validateOut).toContain('PASS  D8-perf-contracts')
    expect(validateOut).toContain(', 0 failed.')
  })
})

describe('KP-Bench Track B task provenance', () => {
  it('pins orchestration-eval verifiers to the content of the eval graders', () => {
    const sha = resolveTaskVerifierSha(
      { taskId: 'B1.1-linear-issue', taskKind: 'orchestration-eval', scenarioId: 'linear-issue' },
      BENCH_ROOT
    )
    expect(sha).toMatch(/^[0-9a-f]{64}$/)
    expect(sha).toBe(computeEvalGradingSha(path.resolve(BENCH_ROOT, '..', '..')))
    expect(
      resolveTaskVerifierSha(
        { taskId: 'B1.2-vague-slack-bug', taskKind: 'orchestration-eval', scenarioId: 'vague' },
        BENCH_ROOT
      )
    ).toBe(sha)
    expect(() =>
      resolveTaskVerifierSha({ taskId: 'X', taskKind: 'kp-bench-task' }, BENCH_ROOT)
    ).toThrow(/no pinned verifierSha/)
    expect(() => resolveTaskVerifierSha({ taskId: 'X', taskKind: 'other' }, BENCH_ROOT)).toThrow(
      /unsupported kind/
    )
  })

  it('fails a live selection that holds non-eval tasks instead of dropping them', () => {
    const manifest = loadAblationManifest(undefined, { benchRoot: BENCH_ROOT })
    expect(() => selectLiveTrackBTasks(manifest)).toThrow(/C1\.0-smoke \(kp-bench-task\)/)
    expect(selectLiveTrackBTasks(manifest, ['B1.1-linear-issue']).map((task) => task.id)).toEqual([
      'B1.1-linear-issue'
    ])
    expect(parseArmList('U,U+VR,full-current')).toEqual(['U', 'U+VR', 'full-current'])
    expect(() => parseArmList('U+ZZ')).toThrow(/Unknown arm/)
  })
})

describe('KP-Bench Track B live execution guard', () => {
  const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
  const runTrack = (...args) =>
    spawnSync(process.execPath, [RUN_SCRIPT, '--track', 'B', ...args], { encoding: 'utf8' })

  it('requires an explicit --stub or --live and never defaults to live trials', () => {
    for (const args of [[], ['--stub', '--live']]) {
      const result = runTrack(...args)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('exactly one of --stub')
      expect(result.stderr).toContain('--live')
    }
  })

  it('refuses live trials under Vitest before planning or spawning anything', async () => {
    expect(() => assertLiveTrackBAllowed({})).not.toThrow()
    expect(() => assertLiveTrackBAllowed({ VITEST: 'true' })).toThrow(/under Vitest/)
    await expect(runTrackBLive({ benchRoot: BENCH_ROOT })).rejects.toThrow(/under Vitest/)
    const result = runTrack('--live', '--k', '1')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('under Vitest')
  })

  // Starts the TypeScript bridge through tsx, whose cold transform can take several seconds.
  it('makes the live bridge refuse to run under Vitest', () => {
    const result = spawnSync(
      path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx'),
      [
        path.join(
          REPO_ROOT,
          'src/cli/bot-orchestration-eval/bot-orchestration-eval-track-b-bridge.ts'
        ),
        '--plan',
        path.join(makeTempDir('kp-track-b-guard-'), 'missing-plan.json')
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, VITEST: 'true' } }
    )
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Refusing to run live Track B trials under Vitest')
  }, 60_000)
})
