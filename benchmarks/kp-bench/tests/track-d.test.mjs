import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildGovernorReport,
  parseGovernorArgs
} from '../../../config/scripts/performance/worker-governor.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { runVerifier as verifyD1 } from '../tasks/D/D1-startup-time/verifier/verify.mjs'
import { runVerifier as verifyD2 } from '../tasks/D/D2-main-thread-jank/verifier/verify.mjs'
import { runVerifier as verifyD3 } from '../tasks/D/D3-paint-latency/verifier/verify.mjs'
import { runVerifier as verifyD4 } from '../tasks/D/D4-terminal-throughput/verifier/verify.mjs'
import { runVerifier as verifyD5 } from '../tasks/D/D5-fleet-gate/verifier/verify.mjs'
import {
  isForcedAdaptiveTrace,
  runVerifier as verifyD6
} from '../tasks/D/D6-worker-governor/verifier/verify.mjs'
import { runVerifier as verifyD7 } from '../tasks/D/D7-cache-disk-growth/verifier/verify.mjs'
import { runVerifier as verifyD8 } from '../tasks/D/D8-perf-contracts/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return filePath
}

function assertValidWrittenVerdict(resultsDir, expectedTaskId, expectedPass) {
  const written = JSON.parse(readFileSync(path.join(resultsDir, 'verdict.json'), 'utf8'))
  expect(validators.validateVerdict(written)).toBe(true)
  expect(written.taskId).toBe(expectedTaskId)
  expect(written.pass).toBe(expectedPass)
  return written
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('KP-Bench Track D registration and verifiers (D1-D8)', () => {
  it('validates all D1-D8 task manifests alongside C1.0-smoke', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const id of [
      'C1.0-smoke',
      'D1-startup-time',
      'D2-main-thread-jank',
      'D3-paint-latency',
      'D4-terminal-throughput',
      'D5-fleet-gate',
      'D6-worker-governor',
      'D7-cache-disk-growth',
      'D8-perf-contracts'
    ]) {
      expect(output).toContain(`PASS  ${id}`)
    }
    expect(output).toContain(', 0 failed.')
  })

  it('D1-startup-time passes within budget and fails on startup regression', () => {
    const dir = makeTempDir('kp-d1-')
    const baselinePath = writeJson(path.join(dir, 'base.json'), {
      label: 'base',
      valid: true,
      summaryMedianMs: { windowReadyMs: 900, daemonReadyMs: 400 }
    })
    const goodPath = writeJson(path.join(dir, 'good.json'), {
      label: 'good',
      valid: true,
      summaryMedianMs: { windowReadyMs: 950, daemonReadyMs: 410 }
    })
    const badPath = writeJson(path.join(dir, 'bad.json'), {
      label: 'bad',
      valid: true,
      summaryMedianMs: { windowReadyMs: 1400, daemonReadyMs: 420 }
    })

    const passOut = path.join(dir, 'pass-out')
    const passVerdict = verifyD1({ candidatePath: goodPath, baselinePath, resultsDir: passOut })
    expect(passVerdict.pass).toBe(true)
    assertValidWrittenVerdict(passOut, 'D1-startup-time', true)

    const failOut = path.join(dir, 'fail-out')
    const failVerdict = verifyD1({ candidatePath: badPath, baselinePath, resultsDir: failOut })
    expect(failVerdict.pass).toBe(false)
    assertValidWrittenVerdict(failOut, 'D1-startup-time', false)
  })

  it('D2-main-thread-jank passes within stall budget and fails on >250ms stall', () => {
    const dir = makeTempDir('kp-d2-')
    const goodPath = writeJson(path.join(dir, 'good.json'), {
      outcome: 'ok',
      totals: { maxGapMs: 85, gapsOver50Ms: 2, gapsOver250Ms: 0 }
    })
    const badPath = writeJson(path.join(dir, 'bad.json'), {
      outcome: 'ok',
      totals: { maxGapMs: 410, gapsOver50Ms: 6, gapsOver250Ms: 2 }
    })

    const passOut = path.join(dir, 'pass-out')
    verifyD2({ candidatePath: goodPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D2-main-thread-jank', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD2({ candidatePath: badPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D2-main-thread-jank', false)
  })

  it('D3-paint-latency passes within 200ms budget and fails when over budget', () => {
    const dir = makeTempDir('kp-d3-')
    const goodPath = writeJson(path.join(dir, 'good.json'), {
      budgetMs: 200,
      verdictMs: 92.4,
      pass: true
    })
    const badPath = writeJson(path.join(dir, 'bad.json'), {
      budgetMs: 200,
      verdictMs: 315.2,
      pass: false
    })

    const passOut = path.join(dir, 'pass-out')
    verifyD3({ candidatePath: goodPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D3-paint-latency', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD3({ candidatePath: badPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D3-paint-latency', false)
  })

  it('D4-terminal-throughput checks terminal perf summaries and Playwright budget reports', () => {
    const dir = makeTempDir('kp-d4-')
    const goodSummaryPath = writeJson(path.join(dir, 'good-summary.json'), {
      summaries: [{ name: 'typing', samples: 20, timedOut: 0, longtaskMaxMs: 42 }]
    })
    const badSummaryPath = writeJson(path.join(dir, 'bad-summary.json'), {
      summaries: [{ name: 'typing', samples: 20, timedOut: 1, longtaskMaxMs: 240 }]
    })
    const goodPipelinePath = writeJson(path.join(dir, 'good-pipeline.json'), {
      throughput: [{ fixture: 'agent-tui', fixtureBytes: 1024 }],
      dsrIdle: { p50: 4, p90: 8, p99: 15, timeouts: 0 },
      dsrUnderLoad: { p50: 10, p90: 20, p99: 38, timeouts: 0 }
    })

    const passOut = path.join(dir, 'pass-out')
    verifyD4({ candidatePath: goodSummaryPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D4-terminal-throughput', true)

    const pipelineOut = path.join(dir, 'pipeline-out')
    verifyD4({ candidatePath: goodPipelinePath, resultsDir: pipelineOut })
    assertValidWrittenVerdict(pipelineOut, 'D4-terminal-throughput', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD4({ candidatePath: badSummaryPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D4-terminal-throughput', false)
  })

  it('D5-fleet-gate passes on PASS report and fails on regressed or incomplete report', () => {
    const dir = makeTempDir('kp-d5-')
    const goodPath = writeJson(path.join(dir, 'good.json'), {
      oldSha: '1111111',
      newSha: '2222222',
      result: 'PASS',
      incomplete: [],
      rows: [{ scenario: 'idle', metric: { key: 'outPerSec' }, verdict: 'ok' }]
    })
    const badPath = writeJson(path.join(dir, 'bad.json'), {
      oldSha: '1111111',
      newSha: '2222222',
      result: 'FAIL',
      incomplete: [],
      rows: [{ scenario: 'idle', metric: { key: 'outPerSec' }, verdict: 'FAIL' }]
    })

    const passOut = path.join(dir, 'pass-out')
    verifyD5({ candidatePath: goodPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D5-fleet-gate', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD5({ candidatePath: badPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D5-fleet-gate', false)
  })

  it('D6-worker-governor parses --json args, builds JSON report, and checks adaptive bounds', () => {
    expect(parseGovernorArgs(['--json', '--out', 'report.json'])).toMatchObject({
      json: true
    })

    const dir = makeTempDir('kp-d6-')
    const goodReport = buildGovernorReport([
      {
        mode: 'static',
        lateness: [2, 4, 6, 8],
        missed: 0,
        rate: 120,
        slots: 4,
        steps: 0,
        reversals: 0,
        stalls: 0,
        worstControl: 110,
        overrun: 1
      },
      {
        mode: 'adaptive',
        lateness: [1, 3, 5, 7],
        missed: 0,
        rate: 118,
        slots: 3.5,
        steps: 2,
        reversals: 1,
        stalls: 0,
        worstControl: 105,
        overrun: 1
      }
    ])
    const badReport = buildGovernorReport([
      {
        mode: 'static',
        lateness: [2, 3, 4, 5],
        missed: 0,
        rate: 120,
        slots: 4,
        steps: 0,
        reversals: 0,
        stalls: 0,
        worstControl: 110,
        overrun: 1
      },
      {
        mode: 'adaptive',
        lateness: [40, 60, 80, 95],
        missed: 10,
        rate: 90,
        slots: 2.5,
        steps: 8,
        reversals: 4,
        stalls: 2,
        worstControl: 400,
        overrun: 15
      }
    ])

    const goodPath = writeJson(path.join(dir, 'good.json'), goodReport)
    const badPath = writeJson(path.join(dir, 'bad.json'), badReport)

    const passOut = path.join(dir, 'pass-out')
    verifyD6({ candidatePath: goodPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D6-worker-governor', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD6({ candidatePath: badPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D6-worker-governor', false)

    // The fixed 4,3 adaptive schedule cannot fail the reversal bound, so it is not scored.
    const forced = assertValidWrittenVerdict(passOut, 'D6-worker-governor', true)
    expect(forced.metrics.adaptiveTraceForced).toBe(true)
    expect(forced.checks.map((check) => check.id)).not.toContain('adaptive-bounded-reversals')
    expect(isForcedAdaptiveTrace({ ...goodReport, adaptiveTrace: 'measured' })).toBe(false)

    // Throughput floor: adaptive must keep at least 0.85x of the static median rate.
    const slowReport = {
      ...goodReport,
      summary: {
        ...goodReport.summary,
        adaptive: { ...goodReport.summary.adaptive, rate: { median: 99 } }
      }
    }
    const slowOut = path.join(dir, 'slow-out')
    verifyD6({
      candidatePath: writeJson(path.join(dir, 'slow.json'), slowReport),
      resultsDir: slowOut
    })
    const slow = assertValidWrittenVerdict(slowOut, 'D6-worker-governor', false)
    expect(slow.checks.find((check) => check.id === 'adaptive-throughput-floor').pass).toBe(false)
    expect(slow.metrics.throughputRatio).toBeCloseTo(0.825, 3)
  })

  it('D7-cache-disk-growth needs a before/after delta and enforces the MiB budget', () => {
    const dir = makeTempDir('kp-d7-')
    const before = path.join(dir, 'before')
    const after = path.join(dir, 'after')
    mkdirSync(path.join(before, '.cache'), { recursive: true })
    mkdirSync(path.join(after, '.cache'), { recursive: true })
    writeFileSync(path.join(before, '.cache', 'chunk.bin'), Buffer.alloc(16 * 1024, 1))
    writeFileSync(path.join(after, '.cache', 'chunk.bin'), Buffer.alloc(80 * 1024, 1))

    const passOut = path.join(dir, 'pass-out')
    const passVerdict = verifyD7({
      candidatePath: after,
      beforePath: before,
      afterPath: after,
      budgetMiB: 1,
      resultsDir: passOut
    })
    expect(passVerdict.metrics.measurement).toBe('delta')
    expect(passVerdict.metrics.diskGrowthMiB).toBeGreaterThan(0)
    assertValidWrittenVerdict(passOut, 'D7-cache-disk-growth', true)

    const baselineVerdict = verifyD7({
      candidatePath: after,
      baselinePath: before,
      budgetMiB: 0.01
    })
    expect(baselineVerdict.metrics.deltaSource).toBe('baseline-dir')
    expect(baselineVerdict.pass).toBe(false)

    // One snapshot is not a delta: unmeasured, never a silent 0 MiB pass.
    const unmeasuredOut = path.join(dir, 'unmeasured-out')
    const unmeasured = verifyD7({ candidatePath: after, budgetMiB: 1, resultsDir: unmeasuredOut })
    expect(unmeasured.metrics.measurement).toBe('unmeasured')
    assertValidWrittenVerdict(unmeasuredOut, 'D7-cache-disk-growth', false)
    const growthOnly = verifyD7({
      candidatePath: writeJson(path.join(dir, 'growth.json'), { growthMiB: 0 })
    })
    expect(growthOnly.metrics.measurement).toBe('unmeasured')
    expect(growthOnly.pass).toBe(false)

    // Empty caches after the build cannot discriminate anything.
    const vacuous = verifyD7({
      candidatePath: writeJson(path.join(dir, 'empty.json'), { beforeMiB: 0, afterMiB: 0 })
    })
    expect(vacuous.metrics.measurement).toBe('vacuous')
    expect(vacuous.pass).toBe(false)
    const artifactDelta = verifyD7({
      candidatePath: writeJson(path.join(dir, 'delta.json'), {
        beforeMiB: 100,
        afterMiB: 140,
        budgetMiB: 32
      })
    })
    expect(artifactDelta.metrics.diskGrowthMiB).toBe(40)
    expect(artifactDelta.pass).toBe(false)
  })

  it('D8-perf-contracts verifies Vitest performance contract JSON results', () => {
    const dir = makeTempDir('kp-d8-')
    const goodPath = writeJson(path.join(dir, 'good.json'), {
      success: true,
      numTotalTests: 254,
      numPassedTests: 254,
      numFailedTests: 0,
      numFailedTestSuites: 0
    })
    const badPath = writeJson(path.join(dir, 'bad.json'), {
      success: false,
      numTotalTests: 254,
      numPassedTests: 252,
      numFailedTests: 2,
      numFailedTestSuites: 1
    })

    const passOut = path.join(dir, 'pass-out')
    verifyD8({ candidatePath: goodPath, resultsDir: passOut })
    assertValidWrittenVerdict(passOut, 'D8-perf-contracts', true)

    const failOut = path.join(dir, 'fail-out')
    verifyD8({ candidatePath: badPath, resultsDir: failOut })
    assertValidWrittenVerdict(failOut, 'D8-perf-contracts', false)

    // Ratchet: known failures are tolerated, a new failure fails, a fixed one is reported.
    const knownFailures = {
      schemaVersion: 1,
      failures: [
        { file: 'src/a.performance.test.ts', test: 'suite known slow' },
        { file: 'src/b.performance.test.ts', test: 'suite fixed now' }
      ]
    }
    const report = (failures) => ({
      success: false,
      numTotalTests: 10,
      numPassedTests: 10 - failures.length,
      numFailedTests: failures.length,
      numFailedTestSuites: failures.length,
      testResults: failures.map(([file, test]) => ({
        name: `/repo/${file}`,
        status: 'failed',
        assertionResults: test === null ? [] : [{ fullName: test, title: test, status: 'failed' }]
      }))
    })
    const tolerated = verifyD8({
      candidatePath: writeJson(
        path.join(dir, 'known.json'),
        report([['src/a.performance.test.ts', 'suite known slow']])
      ),
      knownFailures
    })
    expect(tolerated.pass).toBe(true)
    expect(tolerated.metrics).toMatchObject({
      toleratedFailures: 1,
      newFailures: 0,
      fixedKnownFailures: 1
    })
    expect(tolerated.metrics.shrinkKnownFailures).toEqual([
      'src/b.performance.test.ts > suite fixed now'
    ])
    const regression = verifyD8({
      candidatePath: writeJson(
        path.join(dir, 'new.json'),
        report([
          ['src/a.performance.test.ts', 'suite known slow'],
          ['src/c.performance.test.ts', null]
        ])
      ),
      knownFailures
    })
    expect(regression.pass).toBe(false)
    expect(
      regression.checks.find((check) => check.id === 'perf-contracts-no-new-failures').detail
    ).toContain('src/c.performance.test.ts > *')
  })
})
