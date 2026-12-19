// End-to-end tests for the Track C Live Runner: counterbalanced scheduling, --live guard under
// Vitest, isolated --stub lifecycle with real OrchestrationDb + WAL->DELETE snapshot + baseRef
// exporters + immutable verify.mjs + Ajv scorecard + zero leftover processes or temp dirs.

import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { BenchmarkProcessRegistry } from '../conditions/index.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import {
  bootHeadlessDaemon,
  buildTrackCSchedule,
  parseTrackCArgs,
  resolveTrackCTaskIds,
  runTrackCLive
} from '../runner/track-c-live.mjs'
import { removeSandbox } from '../runner/verifier-checkout.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const TEST_TIMEOUT_MS = 120_000

const cleanupDirs = []
let gradingRepo

function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  cleanupDirs.push(dir)
  return dir
}

function git(cwd, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=kp-bench',
      '-c',
      'user.email=kp-bench@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
}

beforeAll(() => {
  gradingRepo = makeTempDir('kp-track-c-live-repo-')
  git(gradingRepo, 'init', '-q', '-b', 'main')
  for (const relative of [
    'benchmarks/kp-bench/exporters',
    'benchmarks/kp-bench/runner',
    'benchmarks/kp-bench/schema',
    'benchmarks/kp-bench/tasks/C1',
    'benchmarks/kp-bench/tasks/C2',
    'benchmarks/kp-bench/tasks/C3',
    'benchmarks/kp-bench/tasks/C4',
    'benchmarks/kp-bench/tasks/C5',
    'benchmarks/kp-bench/fixtures/repos/seed-0011',
    'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-bundles.json'
  ]) {
    const src = path.join(REPO_ROOT, relative)
    const dst = path.join(gradingRepo, relative)
    mkdirSync(path.dirname(dst), { recursive: true })
    cpSync(src, dst, { recursive: true })
  }
  git(gradingRepo, 'add', '-A')
  git(gradingRepo, 'commit', '-q', '-m', 'Seed Track C live grading repo')
})

afterAll(() => {
  while (cleanupDirs.length > 0) {
    removeSandbox(cleanupDirs.pop())
  }
})

describe('Track C Live Runner', () => {
  it('resolves c-core and builds a deterministic counterbalanced schedule', () => {
    const ids = resolveTrackCTaskIds('c-core')
    expect(ids).toHaveLength(12)
    expect(resolveTrackCTaskIds('C1.1,C2.4')).toEqual([
      'C1.1-parallel-worktree-dependency-merge',
      'C2.4-circuit-breaker-three-failures-escalate'
    ])
    const tasks = ids.slice(0, 3).map((id) => ({ id, track: id.slice(0, 2) }))
    const first = buildTrackCSchedule({ tasks, arms: ['U', 'C'], k: 2, seed: '99', model: 'm1' })
    const second = buildTrackCSchedule({ tasks, arms: ['U', 'C'], k: 2, seed: '99', model: 'm1' })
    expect(first).toEqual(second)
    expect(first).toHaveLength(12)
    // Counterbalanced AB/BA pairs for 2 arms: trial 1 and trial 2 reverse arm order.
    const t1 = first.filter((e) => e.taskId === tasks[0].id && e.trial === 1).map((e) => e.arm)
    const t2 = first.filter((e) => e.taskId === tasks[0].id && e.trial === 2).map((e) => e.arm)
    expect(t2).toEqual(t1.toReversed())
  })

  it('refuses --live inside Vitest and requires exactly one of --stub or --live', async () => {
    await expect(runTrackCLive({ live: true })).rejects.toThrow(
      /Refusing live Track C execution under Vitest/
    )
    await expect(runTrackCLive({ stub: false, live: false })).rejects.toThrow(
      /exactly one of --stub or --live/
    )
    await expect(runTrackCLive({ stub: true, live: true })).rejects.toThrow(
      /exactly one of --stub or --live/
    )
    expect(
      parseTrackCArgs([
        '--tasks',
        'C2.2,C2.4',
        '--arms',
        'U,C',
        '--k',
        '2',
        '--slots',
        '2',
        '--stub',
        '--keep-failed'
      ])
    ).toMatchObject({
      tasks: 'C2.2,C2.4',
      arms: ['U', 'C'],
      k: 2,
      slots: 2,
      stub: true,
      keepFailed: true
    })
  })

  it(
    'runs an end-to-end --stub C-Core lifecycle with real OrchestrationDb, baseRef exporters, immutable verify.mjs, Ajv scorecard, and zero leaked temp dirs',
    async () => {
      const outDir = makeTempDir('kp-track-c-out-')
      const tempParent = makeTempDir('kp-track-c-tmp-')
      const result = await runTrackCLive({
        repoRoot: gradingRepo,
        benchRoot: path.join(gradingRepo, 'benchmarks/kp-bench'),
        tasks: 'C2.2,C2.3,C2.4,C5.1,C5.4',
        arms: ['U', 'C'],
        k: 1,
        slots: 2,
        seed: '42',
        model: 'claude-opus-5-5',
        baseRef: 'main',
        stub: true,
        outDir,
        tempParent,
        initDatabase: (dbPath) => {
          const db = new OrchestrationDb(dbPath)
          db.close()
        }
      })

      expect(result.trials).toHaveLength(10)
      for (const trial of result.trials) {
        expect(trial.pass, `${trial.taskId} (${trial.arm}): ${JSON.stringify(trial.checks)}`).toBe(
          true
        )
        expect(trial.benchSha).toMatch(/^[0-9a-f]{40}$/)
        expect(trial.harnessSha).toMatch(/^[0-9a-f]{64}$/)
        expect(trial.verifierSha).toMatch(/^[0-9a-f]{64}$/)
        expect(trial.exporterSha).toMatch(/^[0-9a-f]{64}$/)
        expect(trial.fixtureSha).toMatch(/^[0-9a-f]{64}$/)
        expect(trial.priceTableSha).toMatch(/^[0-9a-f]{64}$/)
      }

      const c22Trial = result.trials.find((t) => t.taskId.startsWith('C2.2'))
      expect(c22Trial.conditionLog.length).toBeGreaterThanOrEqual(1)
      expect(c22Trial.conditionLog[0].kind).toBe('provider-limit')

      const trialsLines = readFileSync(path.join(outDir, 'trials.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      expect(trialsLines).toHaveLength(10)

      const scorecard = JSON.parse(readFileSync(path.join(outDir, 'scorecard.json'), 'utf8'))
      expect(validators.validateScorecard(scorecard)).toBe(true)
      expect(scorecard.unpublishable).toBe(true)
      expect(existsSync(path.join(outDir, 'scorecard.md'))).toBe(true)

      // Zero leaked trial or exporter sandboxes inside tempParent.
      expect(readdirSync(tempParent)).toEqual([])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'preserves failed trial temp dir only when --keep-failed is enabled and cleans up headless daemon cleanly',
    async () => {
      const tempParent = makeTempDir('kp-track-c-keep-')
      const res = await runTrackCLive({
        repoRoot: gradingRepo,
        benchRoot: path.join(gradingRepo, 'benchmarks/kp-bench'),
        tasks: 'C2.4',
        arms: ['U'],
        k: 1,
        baseRef: 'main',
        stub: true,
        keepFailed: true,
        tempParent,
        initDatabase: (dbPath) => {
          new OrchestrationDb(dbPath).close()
        },
        stubDriver: async () => ({ usage: { input_tokens: 100, output_tokens: 50 } })
      })
      expect(res.trials[0].pass).toBe(false)
      expect(res.trials[0].trialRoot).toBeTruthy()
      expect(existsSync(res.trials[0].trialRoot)).toBe(true)

      // Headless daemon boot strips display vars and stop() leaves zero live processes.
      const daemonDir = makeTempDir('kp-daemon-mock-')
      const mockEntry = path.join(daemonDir, 'mock-knotportd.mjs')
      writeFileSync(
        mockEntry,
        [
          "console.log(JSON.stringify({ type: 'knotport_server_ready', schemaVersion: 1, runtimeId: 'rt_test', boundEndpoint: 'ws://127.0.0.1:41234', hasDisplay: Boolean(process.env.DISPLAY), home: process.env.KNOTPORT_HOME }))",
          'setInterval(() => {}, 1000)'
        ].join('\n')
      )
      const registry = new BenchmarkProcessRegistry()
      const daemon = await bootHeadlessDaemon({
        knotportdEntry: mockEntry,
        homeDir: daemonDir,
        registry,
        env: { DISPLAY: ':99', WAYLAND_DISPLAY: 'wayland-0', XAUTHORITY: '/tmp/x' }
      })
      expect(daemon.ready.hasDisplay).toBe(false)
      expect(daemon.ready.home).toBe(daemonDir)
      await daemon.stop()
      await registry.dispose()
      expect(() => process.kill(daemon.pid, 0)).toThrow()
    },
    TEST_TIMEOUT_MS
  )
})
