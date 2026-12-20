import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSchemaValidators, loadTaskSpec } from '../runner/schema-validation.mjs'
import { findProseRegex, lintTaskV2 } from '../runner/track-b-v2/lint.mjs'
import {
  DEFAULT_TRACK_B_V2_ARMS,
  loadTrackBV2Suite,
  runTrackBV2
} from '../runner/track-b-v2/run-track-b-v2.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUNNER_SCRIPT = path.join(BENCH_ROOT, 'runner', 'track-b-v2', 'run-track-b-v2.mjs')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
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

describe('Track B v2 full 24 public + 6 held-out task suite', () => {
  it('ships 24 public tasks and 6 held-out templates spanning all 6 dimensions', () => {
    const publicSuite = loadTrackBV2Suite({ benchRoot: BENCH_ROOT, includeHeldOut: false })
    const fullSuite = loadTrackBV2Suite({ benchRoot: BENCH_ROOT, includeHeldOut: true })

    expect(publicSuite.tasks).toHaveLength(24)
    expect(fullSuite.tasks).toHaveLength(30)
    expect(publicSuite.tasks.every((entry) => entry.heldOut === false)).toBe(true)

    const heldOut = fullSuite.tasks.filter((entry) => entry.heldOut === true)
    expect(heldOut).toHaveLength(6)
    expect(heldOut.map((entry) => entry.code)).toEqual(['H-1', 'H-2', 'H-3', 'H-4', 'H-5', 'H-6'])

    for (let dimension = 1; dimension <= 6; dimension += 1) {
      const dimPublic = publicSuite.tasks.filter((entry) => entry.dimension === dimension)
      const dimHeldOut = heldOut.filter((entry) => entry.dimension === dimension)
      expect(dimPublic).toHaveLength(4)
      expect(dimHeldOut).toHaveLength(1)
    }
  })

  it('passes schema, derivability, anti-prose-regex, and golden pass/fail lint on 100% of 24+6 tasks', () => {
    const { tasks } = loadTrackBV2Suite({ benchRoot: BENCH_ROOT, includeHeldOut: true })
    expect(tasks).toHaveLength(30)

    for (const entry of tasks) {
      const spec = loadTaskSpec(entry.filePath)
      expect(findProseRegex(spec.predicates, '/predicates')).toEqual([])
      expect(findProseRegex(spec.derivation, '/derivation')).toEqual([])
      expect(lintTaskV2(spec, { validators })).toEqual([])
    }
  })

  it('runs deterministic --stub across all 24 public tasks with Ajv-valid scorecard and V1-V4 passing', async () => {
    const outDir = makeTempDir('kp-b2-v2-stub-')
    const result = await runTrackBV2({
      benchRoot: BENCH_ROOT,
      arms: DEFAULT_TRACK_B_V2_ARMS,
      k: 3,
      seed: '42',
      stub: true,
      outDir
    })

    expect(result.tasks).toHaveLength(24)
    expect(result.schedule).toHaveLength(24 * 4 * 3)
    expect(validators.validateScorecard(result.scorecard)).toBe(true)

    // Stub runs are always marked unpublishable while still evaluating V1-V4 transparently.
    expect(result.scorecard.unpublishable).toBe(true)
    expect(result.scorecard.unpublishableReasons).toEqual(['Dry-run executed with --stub agent'])
    expect(result.scorecard.validity.valid).toBe(true)
    expect(result.scorecard.validity.gates.V1.status).toBe('passed')
    expect(result.scorecard.validity.gates.V2.status).toBe('passed')
    expect(result.scorecard.validity.gates.V3.status).toBe('passed')
    expect(result.scorecard.validity.gates.V4.status).toBe('passed')

    // Paired task-clustered statistics computed across all 24 tasks.
    const uVsC = result.scorecard.aggregates.pairwise.find(
      (row) => row.baselineArm === 'C' && row.candidateArm === 'U'
    )
    expect(uVsC).toBeDefined()
    expect(uVsC.pairedTasks).toBe(24)
    expect(uVsC.passAt1Diff.ciLower).not.toBeNull()
    expect(uVsC.costRatio.ciUpper).not.toBeNull()

    // Typed discovery metrics present on arm buckets.
    expect(result.scorecard.aggregates.byArm.U.typedMetrics.discoveryBytes).toBeGreaterThan(0)
    expect(result.scorecard.aggregates.byArm.H.typedMetrics.discoveryBytes).toBeGreaterThan(
      result.scorecard.aggregates.byArm.U.typedMetrics.discoveryBytes
    )

    // Artifacts written cleanly.
    expect(existsSync(path.join(outDir, 'scorecard.json'))).toBe(true)
    expect(existsSync(path.join(outDir, 'scorecard.md'))).toBe(true)
    expect(existsSync(path.join(outDir, 'schedule.json'))).toBe(true)

    // Deterministic replay with the same seed yields identical results.
    const repeat = await runTrackBV2({
      benchRoot: BENCH_ROOT,
      arms: DEFAULT_TRACK_B_V2_ARMS,
      k: 3,
      seed: '42',
      stub: true
    })
    expect(repeat.scorecard.results).toEqual(result.scorecard.results)
  })

  it('supports injectable live-ready executor and refuses unmocked live runs under Vitest', async () => {
    await expect(runTrackBV2({ benchRoot: BENCH_ROOT, stub: false })).rejects.toThrow(
      /Refusing live Track B v2 execution under Vitest/
    )

    const seenBundles = new Set()
    const custom = await runTrackBV2({
      benchRoot: BENCH_ROOT,
      arms: ['U', 'C'],
      dimensions: [1],
      k: 1,
      seed: '7',
      executor: ({ step, armBundle }) => {
        seenBundles.add(armBundle.id)
        return {
          taskId: step.taskId,
          arm: step.arm,
          model: 'claude-opus-5-5',
          pass: armBundle.id === 'U',
          durationMs: 1200,
          metrics: {
            tokens: { input: 2000, output: 400, cachedInput: 4000, cacheWrite: 200 },
            humanTurns: 0
          }
        }
      }
    })
    expect(custom.tasks).toHaveLength(4)
    expect([...seenBundles].toSorted()).toEqual(['C', 'U'])
    expect(validators.validateScorecard(custom.scorecard)).toBe(true)
  })

  it('executes cleanly via CLI --stub --json', () => {
    const stdout = execFileSync(process.execPath, [RUNNER_SCRIPT, '--stub', '--k', '3', '--json'], {
      encoding: 'utf8'
    })
    const parsed = JSON.parse(stdout)
    expect(validators.validateScorecard(parsed)).toBe(true)
    expect(parsed.results).toHaveLength(24 * 4)
    expect(parsed.validity.valid).toBe(true)
    expect(
      JSON.parse(
        readFileSync(path.join(BENCH_ROOT, 'tasks', 'B2', 'held-out-manifest.json'), 'utf8')
      ).templates
    ).toHaveLength(6)
  })
})
