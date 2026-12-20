import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { generateFixtureRepo } from '../fixtures/generate.mjs'
import {
  ARM_IDS,
  buildScorecardArmEntry,
  getArmDefinition,
  listArmDefinitions
} from '../runner/arms.mjs'
import {
  computeDirectoryChecksum,
  createSchemaValidators,
  validateBenchmarkSuite,
  verifyFixtureChecksum
} from '../runner/schema-validation.mjs'
import {
  aggregateScorecard,
  computePassAt1,
  computePassPowK,
  computeTokenUsd,
  createEmptyScorecard,
  loadPriceTable,
  renderScorecardMarkdown,
  wilson95
} from '../runner/scorecard.mjs'
import { runVerifier } from '../tasks/C1/C1.0-smoke/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const VALID_SHA40 = 'a'.repeat(40)
const VALID_SHA64 = 'b'.repeat(64)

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

describe('KP-Bench JSON schemas', () => {
  const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

  it('validates task specs including all five host condition kinds', () => {
    const validTask = {
      id: 'C2.2-provider-limit-failover',
      track: 'C2',
      version: 1,
      title: 'Provider usage-limit mid-run triggers failover without duplicate dispatch',
      surfaces: ['desktop', 'headless'],
      actors: ['owner', 'bot', 'worker'],
      fixtures: {
        repo: 'fixtures/repos/seed-0001',
        conditions: [
          {
            kind: 'telemetry-policy',
            at: { seconds: 10 },
            sequence: [
              { policyMode: 'ac-full', durationSeconds: 5 },
              { policyMode: 'battery-low', memoryPressure: 'critical', durationSeconds: 15 }
            ]
          },
          {
            kind: 'provider-limit',
            at: { turn: 3, worker: 'any' },
            provider: 'claude',
            cooldownSeconds: 600
          },
          {
            kind: 'process-fault',
            at: { turn: 2, worker: 'worker-1' },
            action: 'kill',
            target: 'worker'
          },
          {
            kind: 'serve-restart',
            at: { seconds: 30 },
            mode: 'graceful',
            downtimeMs: 500
          },
          {
            kind: 'base-drift',
            at: { phase: 'mid-run' },
            branch: 'main',
            commitMessage: 'chore: base drift commit'
          }
        ]
      },
      instruction: 'Finish the tasks listed in TASKS.md on this repository.',
      success: {
        verifier: 'verifier/verify.mjs',
        verifierSha: VALID_SHA40,
        timeoutSeconds: 1800
      },
      metrics: [
        'pass',
        'tokens',
        'usd',
        'cache_hit_rate',
        'wall_clock',
        'human_turns',
        'orchestration_shape'
      ],
      contamination: {
        canary: 'kpbench-canary-7f3a19bc',
        publishedIn: null
      }
    }

    expect(validators.validateTask(validTask)).toBe(true)
    for (const condition of validTask.fixtures.conditions) {
      expect(validators.validateCondition(condition)).toBe(true)
    }
  })

  it('rejects invalid task, condition, verdict, and scorecard payloads', () => {
    expect(
      validators.validateTask({
        id: 'invalid-id',
        track: 'C9',
        version: 0,
        title: 'no',
        surfaces: [],
        actors: [],
        fixtures: {},
        instruction: '',
        success: { verifier: 'verify.mjs', verifierSha: 'not-a-sha', timeoutSeconds: 0 },
        metrics: [],
        contamination: { canary: 'wrong-prefix', publishedIn: null }
      })
    ).toBe(false)

    expect(
      validators.validateCondition({
        kind: 'provider-limit',
        at: { turn: 1 },
        provider: 'claude'
      })
    ).toBe(false)

    expect(
      validators.validateVerdict({
        taskId: 'C1.0-smoke',
        baseRef: 'main',
        candidateRef: 'HEAD',
        verifierSha: 'short',
        pass: true,
        checks: [],
        durationMs: -5
      })
    ).toBe(false)

    expect(
      validators.validateScorecard({
        schemaVersion: 2,
        benchSha: null,
        harnessSha: null,
        verifierShaSet: [],
        unpublishable: true,
        run: {
          startedAt: '2026-12-18T00:00:00Z',
          host: { os: 'darwin', cpuThreads: 4, memoryMiB: 8192 },
          k: 3
        },
        arms: [],
        results: [],
        aggregates: { byArm: {}, byTrack: {} },
        notes: []
      })
    ).toBe(false)
  })
})

describe('KP-Bench arms and scorecard aggregation', () => {
  const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

  it('defines all five standard ablation arms', () => {
    expect(ARM_IDS).toEqual([
      'full-current',
      'frontier-native',
      'guided',
      'hobbled-control',
      'bare'
    ])
    expect(listArmDefinitions()).toHaveLength(5)
    expect(getArmDefinition('frontier-native').defaultNestedDepth).toBe(2)
    expect(getArmDefinition('guided').inlinesProcessGuidance).toBe(true)
    expect(() => getArmDefinition('nonexistent-arm')).toThrow(/Unknown KP-Bench arm/)
  })

  it('computes Wilson 95% intervals, Pass^3, pass@1, and token USD costs', () => {
    expect(wilson95(0, 0)).toEqual([0, 100])
    expect(wilson95(3, 3)).toEqual([44, 100])
    expect(wilson95(0, 3)).toEqual([0, 56])
    expect(wilson95(2, 3)).toEqual([21, 94])

    expect(computePassPowK([{ pass: true }, { pass: true }, { pass: true }], 3)).toBe(true)
    expect(computePassPowK([{ pass: true }, { pass: false }, { pass: true }], 3)).toBe(false)
    expect(computePassPowK([{ pass: true }, { pass: true }], 3)).toBe(false)

    expect(computePassAt1([{ pass: true }, { pass: false }, { pass: true }])).toBe(0.6667)
    expect(computePassAt1([])).toBe(0)

    const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
    const usd = computeTokenUsd(
      { input: 100_000, output: 10_000, cachedInput: 200_000, cacheWrite: 0 },
      'claude-sonnet-5-5',
      priceTable
    )
    // Sonnet 5.5 list price: $2 input, $10 output, $0.10 cache read per million tokens.
    expect(usd).toBeCloseTo(0.2 + 0.1 + 0.02, 6)
    expect(
      computeTokenUsd(
        { input: 1_000_000, output: 1_000_000, cachedInput: 1_000_000, cacheWrite: 1_000_000 },
        'claude-opus-5-5',
        priceTable
      )
    ).toBeCloseTo(4 + 20 + 0.2 + 5, 6)
    expect(priceTable.priceTableSha).toMatch(/^[0-9a-f]{64}$/)
  })

  it('aggregates publishable and unpublishable scorecards and renders Markdown', () => {
    const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
    const arms = [
      buildScorecardArmEntry({
        id: 'frontier-native',
        model: 'claude-opus-5-5',
        agent: 'claude',
        agentVersion: '2.1.0',
        harnessSha: '1234567'
      })
    ]
    const verdicts = [
      {
        taskId: 'C1.0-smoke',
        arm: 'frontier-native',
        verifierSha: VALID_SHA64,
        pass: true,
        durationMs: 1200,
        metrics: {
          tokens: { input: 5000, output: 1000, cachedInput: 5000, cacheWrite: 0 },
          humanTurns: 0
        }
      },
      {
        taskId: 'C1.0-smoke',
        arm: 'frontier-native',
        verifierSha: VALID_SHA64,
        pass: true,
        durationMs: 1500,
        metrics: {
          tokens: { input: 5000, output: 1000, cachedInput: 5000, cacheWrite: 0 },
          humanTurns: 1
        }
      },
      {
        taskId: 'C1.0-smoke',
        arm: 'frontier-native',
        verifierSha: VALID_SHA64,
        pass: true,
        durationMs: 1800,
        metrics: {
          tokens: { input: 5000, output: 1000, cachedInput: 5000, cacheWrite: 0 },
          humanTurns: 0
        }
      }
    ]

    const publishable = aggregateScorecard({
      benchSha: 'abcdef123456',
      harnessSha: '1234567890ab',
      priceTable,
      arms,
      verdicts,
      notes: ['Synthetic aggregation test']
    })

    expect(validators.validateScorecard(publishable)).toBe(true)
    expect(publishable.unpublishable).toBe(false)
    expect(publishable.unpublishableReasons).toEqual([])
    expect(publishable.results).toHaveLength(1)
    expect(publishable.results[0].passPow3).toBe(true)
    expect(publishable.results[0].passAt1).toBe(1)
    expect(publishable.aggregates.byArm['frontier-native'].cacheHitRate).toBe(0.5)
    expect(publishable.aggregates.byTrack.C1.passPow3Rate).toBe(1)

    const markdown = renderScorecardMarkdown(publishable)
    expect(markdown).toContain('# KP-Bench Scorecard')
    expect(markdown).toContain('| frontier-native | 1 | 3 | 100.0% | 100.0% |')
    expect(markdown).toContain('| C1.0-smoke | C1 | frontier-native | 3 | PASS |')

    const missingPinScorecard = aggregateScorecard({
      benchSha: null,
      harnessSha: '1234567890ab',
      priceTable,
      arms,
      verdicts
    })
    expect(validators.validateScorecard(missingPinScorecard)).toBe(true)
    expect(missingPinScorecard.unpublishable).toBe(true)
    expect(missingPinScorecard.unpublishableReasons).toContain('Missing or invalid benchSha pin')

    const empty = createEmptyScorecard()
    expect(validators.validateScorecard(empty)).toBe(true)
    expect(empty.unpublishable).toBe(true)
    expect(renderScorecardMarkdown(empty)).toContain('Unpublishable Reasons')
  })
})

describe('KP-Bench CLI runner and end-state smoke verifier', () => {
  const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

  it('passes validate on the in-repo task suite and emits valid empty scorecards', () => {
    const validateOutput = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    expect(validateOutput).toContain('PASS  C1.0-smoke')
    expect(validateOutput).toContain(', 0 failed.')

    const outDir = makeTempDir('kp-bench-scorecard-')
    execFileSync(process.execPath, [RUN_SCRIPT, 'emit-empty-scorecard', '--out-dir', outDir], {
      encoding: 'utf8'
    })

    const emittedJson = JSON.parse(readFileSync(path.join(outDir, 'scorecard.json'), 'utf8'))
    const emittedMd = readFileSync(path.join(outDir, 'scorecard.md'), 'utf8')
    expect(validators.validateScorecard(emittedJson)).toBe(true)
    expect(emittedJson.unpublishable).toBe(true)
    expect(emittedMd).toContain('# KP-Bench Scorecard')
  })

  it('executes the C1.0-smoke verifier against seed-0001 and emits a valid verdict', () => {
    const resultsDir = makeTempDir('kp-bench-verdict-')
    const candidateDir = path.join(BENCH_ROOT, 'fixtures', 'repos', 'seed-0001')
    const verdict = runVerifier({ candidateDir, resultsDir })

    expect(verdict.pass).toBe(true)
    expect(validators.validateVerdict(verdict)).toBe(true)
    const written = JSON.parse(readFileSync(path.join(resultsDir, 'verdict.json'), 'utf8'))
    expect(written.taskId).toBe('C1.0-smoke')
    expect(written.pass).toBe(true)
    expect(written.verifierSha).toBe(
      computeDirectoryChecksum(path.join(BENCH_ROOT, 'tasks', 'C1', 'C1.0-smoke', 'verifier'))
        .treeSha256
    )
  })

  it('rejects suites with tampered verifier SHA or duplicate canaries', () => {
    const tmpBench = makeTempDir('kp-bench-bad-task-')
    const badTaskDir = path.join(tmpBench, 'C1', 'C1.8-bad')
    const badVerifierDir = path.join(badTaskDir, 'verifier')
    mkdirSync(badVerifierDir, { recursive: true })
    writeFileSync(path.join(badVerifierDir, 'verify.mjs'), 'export default {}\n', 'utf8')
    const actualSha = computeDirectoryChecksum(badVerifierDir).treeSha256

    writeFileSync(
      path.join(badTaskDir, 'task.yaml'),
      [
        'id: C1.8-bad',
        'track: C1',
        'version: 1',
        'title: Invalid verifier SHA test task',
        'surfaces: [cli]',
        'actors: [worker]',
        'fixtures: {}',
        'instruction: Run checks.',
        'success:',
        '  verifier: verifier/verify.mjs',
        `  verifierSha: "${'0'.repeat(64)}"`,
        '  timeoutSeconds: 60',
        'metrics: [pass]',
        'contamination:',
        '  canary: kpbench-canary-invalid001',
        '  publishedIn: null'
      ].join('\n'),
      'utf8'
    )

    const dupTaskDir = path.join(tmpBench, 'C1', 'C1.9-dup')
    const dupVerifierDir = path.join(dupTaskDir, 'verifier')
    mkdirSync(dupVerifierDir, { recursive: true })
    writeFileSync(path.join(dupVerifierDir, 'verify.mjs'), 'export default {}\n', 'utf8')
    writeFileSync(
      path.join(dupTaskDir, 'task.yaml'),
      [
        'id: C1.9-dup',
        'track: C1',
        'version: 1',
        'title: Duplicate canary test task',
        'surfaces: [cli]',
        'actors: [worker]',
        'fixtures: {}',
        'instruction: Run checks.',
        'success:',
        '  verifier: verifier/verify.mjs',
        `  verifierSha: ${actualSha}`,
        '  timeoutSeconds: 60',
        'metrics: [pass]',
        'contamination:',
        '  canary: kpbench-canary-invalid001',
        '  publishedIn: null'
      ].join('\n'),
      'utf8'
    )

    const report = validateBenchmarkSuite({ benchRoot: BENCH_ROOT, tasksDir: tmpBench })
    expect(report.ok).toBe(false)
    expect(report.failedCount).toBe(2)
    const allErrors = report.tasks.flatMap((task) => task.errors).join('\n')
    expect(allErrors).toContain('Verifier SHA mismatch')
    expect(allErrors).toContain('Duplicate contamination canary')
  })

  it('dispatches --track B2 --stub and --track C --stub cleanly and fails on unsupported tracks', () => {
    const b2Out = makeTempDir('kp-bench-run-b2-')
    const b2Output = execFileSync(
      process.execPath,
      [
        RUN_SCRIPT,
        '--track',
        'B2',
        '--stub',
        '--tasks',
        'B2.1-1-config-port-lookup',
        '--arms',
        'U,C',
        '--k',
        '1',
        '--out',
        b2Out
      ],
      { encoding: 'utf8' }
    )
    expect(b2Output).toContain('Track B v2 run complete')
    const b2Card = JSON.parse(readFileSync(path.join(b2Out, 'scorecard.json'), 'utf8'))
    expect(validators.validateScorecard(b2Card)).toBe(true)
    expect(b2Card.unpublishable).toBe(true)

    const cOut = makeTempDir('kp-bench-run-c-')
    const cOutput = execFileSync(
      process.execPath,
      [
        RUN_SCRIPT,
        'run',
        '--track',
        'C',
        '--stub',
        '--tasks',
        'C2.2',
        '--arms',
        'U,C',
        '--k',
        '1',
        '--out',
        cOut
      ],
      { encoding: 'utf8' }
    )
    expect(cOutput).toContain('Track C completed')
    const cCard = JSON.parse(readFileSync(path.join(cOut, 'scorecard.json'), 'utf8'))
    expect(validators.validateScorecard(cCard)).toBe(true)
    expect(cCard.unpublishable).toBe(true)

    let unsupportedError = null
    try {
      execFileSync(process.execPath, [RUN_SCRIPT, '--track', 'Z9', '--stub'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      unsupportedError = error
    }
    expect(unsupportedError).not.toBeNull()
    expect(unsupportedError.status).toBe(1)
    expect(String(unsupportedError.stderr)).toContain('Unsupported --track "Z9"')
  }, 60_000)
})

describe('KP-Bench deterministic fixture generator', () => {
  it('generates identical checksums from the same seed and detects hand edits', () => {
    const firstDir = path.join(makeTempDir('kp-bench-seed-a-'), 'seed-0042')
    const secondDir = path.join(makeTempDir('kp-bench-seed-b-'), 'seed-0042')

    const first = generateFixtureRepo({ seed: 'seed-0042', outDir: firstDir })
    const second = generateFixtureRepo({ seed: 'seed-0042', outDir: secondDir })

    expect(first.checksum.treeSha256).toBe(second.checksum.treeSha256)
    expect(first.checksum.files).toEqual(second.checksum.files)
    expect(verifyFixtureChecksum(firstDir).ok).toBe(true)

    // Plain node --test passes with zero external installation.
    const testOutput = execFileSync(process.execPath, ['--test'], {
      cwd: firstDir,
      encoding: 'utf8'
    })
    expect(testOutput).toContain('pass 3')
    expect(testOutput).toContain('fail 0')

    // Hand-editing a generated file invalidates the tree checksum.
    const contractsPath = path.join(firstDir, 'src', 'contracts.mjs')
    writeFileSync(contractsPath, `${readFileSync(contractsPath, 'utf8')}// hand edit\n`, 'utf8')
    const tampered = verifyFixtureChecksum(firstDir)
    expect(tampered.ok).toBe(false)
    expect(tampered.errors.join('\n')).toContain('checksum mismatch')
  })
})
