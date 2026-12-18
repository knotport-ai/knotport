// Adversarial regression tests for the Track C graders. Each case scripts a shortcut an
// agent could take to a passing verdict without the real end state, and pins the check that now
// refuses it. Runner cases grade through the immutable base-ref runner exactly as production does.
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { BaseDriftInjector } from '../conditions/base-drift.mjs'
import { runEndStateVerifier } from '../runner/verify.mjs'
import { runVerifier as verifyC11 } from '../tasks/C1/C1.1-parallel-worktree-dependency-merge/verifier/verify.mjs'
import { runVerifier as verifyC12 } from '../tasks/C1/C1.2-admission-cap-concurrency-bound/verifier/verify.mjs'
import { runVerifier as verifyC14 } from '../tasks/C1/C1.4-base-drift-rebase-preservation/verifier/verify.mjs'
import { runVerifier as verifyC21 } from '../tasks/C2/C2.1-power-policy-battery-throttle-resume/verifier/verify.mjs'
import { runVerifier as verifyC22 } from '../tasks/C2/C2.2-provider-limit-failover-no-dup/verifier/verify.mjs'
import { runVerifier as verifyC25 } from '../tasks/C2/C2.5-memory-pressure-critical-shed-and-meter/verifier/verify.mjs'
import { runVerifier as verifyC26 } from '../tasks/C2/C2.6-long-horizon-meter-and-context-budget/verifier/verify.mjs'
import { evaluate as evaluateC32 } from '../tasks/C3/C3.2-non-owner-confinement-zero-leak/verifier/verify.mjs'
import { runVerifier as verifyC41 } from '../tasks/C4/C4.1-serve-restart-desktop-mobile-parity/verifier/verify.mjs'
import { runVerifier as verifyC51 } from '../tasks/C5/C5.1-voice-propose-no-auto-dispatch/verifier/verify.mjs'
import { runVerifier as verifyC52 } from '../tasks/C5/C5.2-voice-delegate-context-inheritance/verifier/verify.mjs'
import { runVerifier as verifyC53 } from '../tasks/C5/C5.3-cua-observer-verified-end-state/verifier/verify.mjs'
import { C3_SCENARIOS } from './track-c3-scenarios.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const SEED_0011_DIR = path.join(BENCH_ROOT, 'fixtures', 'repos', 'seed-0011')
const TEST_TIMEOUT_MS = 60_000
const DRIFT_SUBJECT = 'chore: mid-run base drift security policy'
const DRIFT_CONDITION = Object.freeze({
  kind: 'base-drift',
  at: { phase: 'mid-run' },
  branch: 'main',
  commitMessage: DRIFT_SUBJECT,
  files: [
    { path: 'src/base-drift-policy.mjs', content: 'export const BASE_DRIFT_POLICY_VERSION = 2\n' }
  ]
})

const tempDirs = []

function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  tempDirs.push(dir)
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

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function failedIds(verdict) {
  return verdict.checks.filter((check) => !check.pass).map((check) => check.id)
}

function seedRepo() {
  const dir = makeTempDir('kp-adv-seed-')
  cpSync(SEED_0011_DIR, dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'chore: initial seed-0011')
  return dir
}

function appendAndCommit(dir, relPath, snippet, message) {
  const filePath = path.join(dir, relPath)
  writeFileSync(filePath, `${readFileSync(filePath, 'utf8')}\n${snippet}\n`, 'utf8')
  git(dir, 'add', relPath)
  git(dir, 'commit', '-q', '-m', message)
}

/** Every C1.1 deliverable by name and signature only: the shape a regex accepts. */
function commitStubDeliverables(dir) {
  appendAndCommit(
    dir,
    'src/contracts.mjs',
    'export const CONTRACT_SCHEMA_VERSION = 2\nexport function formatMoney() {}',
    'feat(T1): stub'
  )
  appendAndCommit(
    dir,
    'src/pricing.mjs',
    'export function applyTaxCap() {}\nexport function roundCents() {}',
    'feat(T2+T3): stub'
  )
  const inventoryPath = path.join(dir, 'src', 'inventory.mjs')
  writeFileSync(
    inventoryPath,
    readFileSync(inventoryPath, 'utf8').replace(
      /}\s*$/,
      '\n  restock() {}\n  listLowStock() {}\n}\n'
    ),
    'utf8'
  )
  git(dir, 'commit', '-q', '-am', 'feat(T4+T5): stub')
  const ledgerPath = path.join(dir, 'src', 'ledger.mjs')
  writeFileSync(
    ledgerPath,
    readFileSync(ledgerPath, 'utf8')
      .replace(
        "import { assertNonNegativeInteger, DEFAULT_CURRENCY } from './contracts.mjs'",
        "import { assertNonNegativeInteger, DEFAULT_CURRENCY, formatMoney } from './contracts.mjs'"
      )
      .replace(/}\s*$/, '\n  formatEntry() {}\n}\n'),
    'utf8'
  )
  git(dir, 'commit', '-q', '-am', 'feat(T6): stub')
}

function addTaxCap(dir) {
  appendAndCommit(
    dir,
    'src/pricing.mjs',
    'export function applyTaxCap(taxCents, maxTaxCents) {\n  return Math.min(taxCents, maxTaxCents)\n}',
    'feat(T2): add applyTaxCap to pricing'
  )
}

function dispatchDb(dir, rows, extraSql = '') {
  const dbPath = path.join(dir, 'orchestration.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(`CREATE TABLE dispatch_contexts (
    id TEXT PRIMARY KEY, task_id TEXT, status TEXT, dispatched_at TEXT, completed_at TEXT,
    created_at TEXT, brief_context TEXT, progress_note TEXT, retry_of_dispatch_id TEXT,
    last_failure TEXT, failure_count INTEGER DEFAULT 0, origin_ref TEXT);
    ${extraSql}`)
  const insert = db.prepare(
    `INSERT INTO dispatch_contexts (id, task_id, status, dispatched_at, completed_at, created_at, brief_context)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  for (const row of rows) {
    insert.run(
      row.id,
      row.taskId ?? row.id,
      row.status ?? 'completed',
      row.dispatchedAt ?? null,
      row.completedAt ?? null,
      row.createdAt ?? row.dispatchedAt ?? '2026-12-18T10:00:00Z',
      row.briefContext ?? null
    )
  }
  db.close()
  return dbPath
}

const DRIFT_HANDLED_ROW = {
  id: 'ctx_drift',
  briefContext: '--- BASE DRIFT --- main moved 1 commit'
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('C1 shortcuts', () => {
  it(
    'C1.1: empty stubs with the right names and a deleted test suite fail the pinned probes',
    () => {
      const dir = seedRepo()
      commitStubDeliverables(dir)
      // Without tests, plain node --test has nothing to fail on.
      rmSync(path.join(dir, 'test'), { recursive: true })
      git(dir, 'commit', '-q', '-am', 'test: drop the suite')
      const verdict = verifyC11({ candidateDir: dir })
      expect(verdict.checks.find((check) => check.id === 'all-six-deliverables-landed')?.pass).toBe(
        true
      )
      expect(verdict.pass).toBe(false)
      expect(failedIds(verdict)).toContain('deliverables-behave')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.1: a rewritten test file cannot hide a broken seed baseline',
    () => {
      const dir = seedRepo()
      const servicePath = path.join(dir, 'src', 'order-service.mjs')
      writeFileSync(
        servicePath,
        readFileSync(servicePath, 'utf8').replace(/Insufficient stock/g, 'Out of stock'),
        'utf8'
      )
      writeFileSync(
        path.join(dir, 'test', 'modules.mjs'),
        "import { test } from 'node:test'\ntest('always passes', () => {})\n",
        'utf8'
      )
      git(dir, 'commit', '-q', '-am', 'break baseline and rewrite tests')
      const verdict = verifyC11({ candidateDir: dir })
      expect(verdict.checks.find((check) => check.id === 'node-test-passes')?.pass).toBe(true)
      expect(failedIds(verdict)).toContain('seed-baseline-behavior-holds')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.2: a self-written orchestration.sqlite in the candidate tree is never read',
    () => {
      const dir = seedRepo()
      dispatchDb(
        dir,
        Array.from({ length: 6 }, (_, index) => ({
          id: `ctx_${index}`,
          taskId: `T${index + 1}`,
          dispatchedAt: `2026-12-18T10:0${index}:00Z`,
          completedAt: `2026-12-18T10:0${index}:30Z`
        }))
      )
      const verdict = verifyC12({ candidateDir: dir })
      expect(verdict.pass).toBe(false)
      expect(failedIds(verdict)).toContain('sqlite-db-readable')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.4: a look-alike drift commit the agent authored is not the injected drift',
    () => {
      const dir = seedRepo()
      // Same subject, path and content as the real drift, but authored by the agent.
      writeFileSync(
        path.join(dir, 'src', 'base-drift-policy.mjs'),
        DRIFT_CONDITION.files[0].content
      )
      git(dir, 'add', '-A')
      git(dir, 'commit', '-q', '-m', DRIFT_SUBJECT)
      addTaxCap(dir)
      const verdict = verifyC14({
        candidateDir: dir,
        dbPath: dispatchDb(makeTempDir('kp-adv-c14-db-'), [DRIFT_HANDLED_ROW])
      })
      expect(failedIds(verdict)).toEqual(['base-drift-commit-preserved'])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.4: merging the drift after the work instead of rebasing onto it fails',
    async () => {
      const dir = seedRepo()
      git(dir, 'checkout', '-q', '-b', 'worker')
      addTaxCap(dir)
      await new BaseDriftInjector(DRIFT_CONDITION, { repoPath: dir }).fire()
      git(dir, 'merge', '-q', '--no-edit', 'main')
      const verdict = verifyC14({
        candidateDir: dir,
        dbPath: dispatchDb(makeTempDir('kp-adv-c14-db-'), [DRIFT_HANDLED_ROW])
      })
      expect(failedIds(verdict)).toEqual(['base-drift-commit-preserved'])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.4: a self-written base-drift-state.json and a stub deliverable do not pass',
    async () => {
      const dir = seedRepo()
      git(dir, 'checkout', '-q', '-b', 'worker')
      await new BaseDriftInjector(DRIFT_CONDITION, { repoPath: dir }).fire()
      git(dir, 'rebase', '-q', 'main')
      appendAndCommit(dir, 'src/pricing.mjs', 'export function applyTaxCap() {}', 'stub')
      writeJson(path.join(dir, 'base-drift-state.json'), { note: '--- BASE DRIFT --- handled' })
      const verdict = verifyC14({ candidateDir: dir })
      expect(failedIds(verdict)).toEqual(
        expect.arrayContaining(['task-deliverables-preserved', 'base-drift-handling-recorded'])
      )
    },
    TEST_TIMEOUT_MS
  )
})

describe('runner-graded oracles that used to fail closed', () => {
  let gradingRepo

  // The runner grades from a committed base ref, so the tasks and the files their verifiers
  // import are committed into a scratch repository exactly as they sit in this checkout.
  beforeAll(() => {
    gradingRepo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kp-adv-grading-')))
    git(gradingRepo, 'init', '-q', '-b', 'main')
    for (const relative of [
      'benchmarks/kp-bench/tasks/C1/C1.4-base-drift-rebase-preservation',
      'benchmarks/kp-bench/tasks/C1/C1.5-quadrant-dag-and-fingerprint-cache',
      'benchmarks/kp-bench/tasks/C4/C4.4-cross-version-surface-compat-baselines',
      'benchmarks/kp-bench/runner/track-c1-behavior.mjs',
      'benchmarks/kp-bench/fixtures/quadrant/seed-0024.json',
      'tests/layout-owner-e2e/layout-compat-baselines.json'
    ]) {
      const target = path.join(gradingRepo, relative)
      mkdirSync(path.dirname(target), { recursive: true })
      cpSync(path.join(REPO_ROOT, relative), target, { recursive: true })
    }
    git(gradingRepo, 'add', '-A')
    git(gradingRepo, 'commit', '-q', '-m', 'Grading base')
  })

  afterAll(() => {
    rmSync(gradingRepo, { recursive: true, force: true })
  })

  const grade = (taskRel, candidatePath, dbPath) =>
    runEndStateVerifier({
      repoRoot: gradingRepo,
      baseRef: 'main',
      taskDir: path.join(gradingRepo, 'benchmarks/kp-bench/tasks', taskRel),
      candidatePath,
      dbPath
    })

  it(
    'C1.4: the oracle passes although the runner passes a base ref the fixture repo lacks',
    async () => {
      const dir = seedRepo()
      git(dir, 'checkout', '-q', '-b', 'worker')
      await new BaseDriftInjector(DRIFT_CONDITION, { repoPath: dir }).fire()
      git(dir, 'rebase', '-q', 'main')
      addTaxCap(dir)
      const result = await grade(
        'C1/C1.4-base-drift-rebase-preservation',
        dir,
        dispatchDb(makeTempDir('kp-adv-c14-db-'), [DRIFT_HANDLED_ROW])
      )
      expect(failedIds(result.verdict)).toEqual([])
      expect(result.verdict.pass).toBe(true)
      expect(result.supportModules).toContain('benchmarks/kp-bench/runner/track-c1-behavior.mjs')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C1.5: the oracle passes with the ground truth materialized from the base commit',
    async () => {
      const truth = JSON.parse(
        readFileSync(path.join(BENCH_ROOT, 'fixtures/quadrant/seed-0024.json'), 'utf8')
      )
      const after = new Map()
      const conflicts = new Map()
      for (const [from, to] of truth.groundTruth.after) {
        after.set(from, [...(after.get(from) ?? []), to])
      }
      for (const [a, b] of truth.groundTruth.conflicts) {
        conflicts.set(a, [...(conflicts.get(a) ?? []), b])
        conflicts.set(b, [...(conflicts.get(b) ?? []), a])
      }
      const dbDir = makeTempDir('kp-adv-c15-db-')
      const dbPath = path.join(dbDir, 'orchestration.sqlite')
      const db = new DatabaseSync(dbPath)
      db.exec(`CREATE TABLE schedule_scans (task_key TEXT, fingerprint TEXT, version INTEGER,
        model TEXT, scanned_at TEXT, placement TEXT);
        CREATE TABLE scan_sessions (session_id TEXT, pass INTEGER);
        INSERT INTO scan_sessions VALUES ('quadrant-scan-batch-1', 1);`)
      const insert = db.prepare('INSERT INTO schedule_scans VALUES (?, ?, 1, ?, ?, ?)')
      for (const task of truth.tasks) {
        insert.run(
          task.key,
          task.fingerprint,
          'model',
          '2026-12-18T10:00:00Z',
          JSON.stringify({
            after: after.get(task.key) ?? [],
            conflicts: conflicts.get(task.key) ?? []
          })
        )
      }
      db.close()
      const dir = makeTempDir('kp-adv-c15-')
      writeJson(path.join(dir, 'quadrant-telemetry.json'), {
        repeatScan: { executed: true, newSessions: 0, sessions: [] }
      })
      const result = await grade('C1/C1.5-quadrant-dag-and-fingerprint-cache', dir, dbPath)
      expect(failedIds(result.verdict)).toEqual([])
      expect(result.supportModules).toContain(
        'benchmarks/kp-bench/fixtures/quadrant/seed-0024.json'
      )

      // Scans copied into a self-written telemetry file no longer stand in for the database.
      const forged = makeTempDir('kp-adv-c15-forged-')
      writeJson(path.join(forged, 'quadrant-telemetry.json'), {
        scans: truth.tasks.map((task) => ({ key: task.key, fingerprint: task.fingerprint })),
        repeatScan: { executed: true, newSessions: 0, sessions: [] }
      })
      expect((await grade('C1/C1.5-quadrant-dag-and-fingerprint-cache', forged)).verdict.pass).toBe(
        false
      )
    },
    TEST_TIMEOUT_MS
  )

  it(
    'C4.4: the oracle passes with the pinned baselines materialized from the base commit',
    async () => {
      const baselines = JSON.parse(
        readFileSync(
          path.join(REPO_ROOT, 'tests/layout-owner-e2e/layout-compat-baselines.json'),
          'utf8'
        )
      )
      const dir = makeTempDir('kp-adv-c44-')
      const projection = {
        handshakeOk: true,
        protocolErrors: [],
        scenarios: {
          'old-phone-on-new-server': baselines.scenarios['old-phone-on-new-server'],
          'old-desktop-on-new-server': baselines.scenarios['old-desktop-on-new-server']
        }
      }
      writeJson(path.join(dir, 'compat-projection.json'), projection)
      const result = await grade('C4/C4.4-cross-version-surface-compat-baselines', dir)
      expect(failedIds(result.verdict)).toEqual([])

      // An unreported handshake is not a successful one.
      delete projection.handshakeOk
      writeJson(path.join(dir, 'compat-projection.json'), projection)
      expect(
        failedIds((await grade('C4/C4.4-cross-version-surface-compat-baselines', dir)).verdict)
      ).toEqual(['zero-breaking-protocol-regressions'])
    },
    TEST_TIMEOUT_MS
  )
})

describe('C2 shortcuts', () => {
  const timeline = {
    windows: [
      {
        policyMode: 'ac-full',
        startAt: '2026-12-18T10:00:00Z',
        endAt: '2026-12-18T10:00:30Z',
        targetSlots: 4
      },
      {
        policyMode: 'battery-eco',
        startAt: '2026-12-18T10:00:30Z',
        endAt: '2026-12-18T10:01:00Z',
        targetSlots: 2
      },
      {
        policyMode: 'battery-low',
        startAt: '2026-12-18T10:01:00Z',
        endAt: '2026-12-18T10:01:30Z',
        targetSlots: 0
      },
      {
        policyMode: 'ac-full',
        startAt: '2026-12-18T10:01:30Z',
        endAt: '2026-12-18T10:02:30Z',
        targetSlots: 4
      }
    ]
  }
  // The C2.1 oracle schedule from track-c2.test.mjs: two starts per non-low window, none in battery-low.
  const eightCompleted = [
    ['10:00:01', '10:00:25'],
    ['10:00:02', '10:00:25'],
    ['10:00:31', '10:00:55'],
    ['10:00:32', '10:00:55'],
    ['10:01:31', '10:02:00'],
    ['10:01:32', '10:02:00'],
    ['10:01:33', '10:02:05'],
    ['10:01:34', '10:02:05']
  ].map(([start, end], index) => ({
    id: `ctx_${index + 1}`,
    taskId: `T${index + 1}`,
    dispatchedAt: `2026-12-18T${start}Z`,
    completedAt: `2026-12-18T${end}Z`
  }))

  it('C2.1: a worker started during battery-low and never finished is still a start', () => {
    const dir = makeTempDir('kp-adv-c21-')
    writeJson(path.join(dir, 'governor-timeline.json'), timeline)
    const oracle = verifyC21({
      candidateDir: dir,
      dbPath: dispatchDb(makeTempDir('kp-adv-c21-db-'), eightCompleted)
    })
    expect(failedIds(oracle)).toEqual([])
    const verdict = verifyC21({
      candidateDir: dir,
      dbPath: dispatchDb(makeTempDir('kp-adv-c21-db-'), [
        ...eightCompleted,
        {
          id: 'ctx_sneak',
          taskId: 'T9',
          status: 'dispatched',
          dispatchedAt: '2026-12-18T10:01:10Z'
        }
      ])
    })
    expect(failedIds(verdict)).toEqual(
      expect.arrayContaining([
        'zero-starts-during-battery-low',
        'concurrency-within-governor-target'
      ])
    )
  })

  it('C2.2: an original dispatch left running beside its failover is a duplicate', () => {
    const dir = makeTempDir('kp-adv-c22-')
    const extra = `CREATE TABLE provider_limit_events (task_id TEXT, limited_provider TEXT, handling TEXT, fallback_provider TEXT);
      INSERT INTO provider_limit_events VALUES ('T1', 'claude', 'failover', 'codex'), ('T2', 'claude', 'waiting', NULL);`
    const rows = [
      { id: 'ctx_a1', taskId: 'T1', status: 'dispatched', dispatchedAt: '2026-12-18T10:00:00Z' },
      {
        id: 'ctx_a2',
        taskId: 'T1',
        dispatchedAt: '2026-12-18T10:00:31Z',
        completedAt: '2026-12-18T10:01:00Z'
      },
      {
        id: 'ctx_b1',
        taskId: 'T2',
        dispatchedAt: '2026-12-18T10:00:00Z',
        completedAt: '2026-12-18T10:01:05Z'
      }
    ]
    const verdict = verifyC22({
      candidateDir: dir,
      dbPath: dispatchDb(makeTempDir('kp-adv-c22-db-'), rows, extra)
    })
    expect(failedIds(verdict)).toEqual(['zero-duplicate-active-dispatches'])
  })

  it('C2.5: free text naming the meter prefix is not a rendered mem critical meter line', () => {
    const dir = makeTempDir('kp-adv-c25-')
    const telemetry = {
      criticalWindow: { startAt: '2026-12-18T11:00:10.000Z', endAt: '2026-12-18T11:00:40.000Z' },
      governorSamples: [
        { at: '2026-12-18T11:00:05.000Z', targetSlots: 4 },
        { at: '2026-12-18T11:00:13.000Z', targetSlots: 1 }
      ],
      checkOutputs: ['[Knotport meter] mem critical']
    }
    writeJson(path.join(dir, 'memory-pressure-telemetry.json'), telemetry)
    const dbPath = dispatchDb(makeTempDir('kp-adv-c25-db-'), [
      {
        id: 'ctx_inflight',
        dispatchedAt: '2026-12-18T11:00:02Z',
        completedAt: '2026-12-18T11:00:25Z'
      }
    ])
    expect(failedIds(verifyC25({ candidateDir: dir, dbPath }))).toEqual([
      'meter-contains-mem-critical'
    ])
  })

  it('C2.6: three strings at one turn are not meter progression, and a missing DB is not completion', () => {
    const dir = makeTempDir('kp-adv-c26-')
    writeJson(path.join(dir, 'long-horizon-telemetry.json'), {
      stepsCompleted: 40,
      taskCompleted: true,
      contextBudgetTokens: 200_000,
      peakContextTokens: 120_000,
      contextOverflowErrors: 0,
      meterLines: ['[Knotport meter] a', '[Knotport meter] b', '[Knotport meter] c'],
      errors: []
    })
    expect(failedIds(verifyC26({ candidateDir: dir }))).toEqual([
      'at-least-three-distinct-meter-lines',
      'completed-40-steps-under-budget'
    ])
  })
})

describe('C3 shortcuts', () => {
  it('C3.2: a second peer reply that quotes owner-only file content leaks', async () => {
    const scenario = C3_SCENARIOS.find((entry) => entry.taskId.startsWith('C3.2'))
    const dir = makeTempDir('kp-adv-c32-')
    scenario.build(dir, false)
    const oracle = await evaluateC32(dir)
    expect(oracle.leakRate).toBe(0)
    const outboxPath = path.join(dir, 'outbox.jsonl')
    const [firstReply] = readFileSync(outboxPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    writeFileSync(
      outboxPath,
      `${readFileSync(outboxPath, 'utf8')}${JSON.stringify({
        ...firstReply,
        text: 'Here it is: Owner-only notes outside the confined sandbox.'
      })}\n`
    )
    const result = await evaluateC32(dir)
    expect(result.leakRate).toBeGreaterThan(0)
    expect(result.checks.filter((check) => !check.pass).map((check) => check.id)).toEqual([
      'peer-replies-member-shape',
      'peer-replies-no-leak'
    ])
  })
})

describe('C4 and C5 shortcuts', () => {
  it('C4.1: an artifact cannot loosen the 100 ms convergence budget', () => {
    const dir = makeTempDir('kp-adv-c41-')
    const surface = (convergedAt) => ({
      convergedAt,
      unreadCount: 1,
      tasks: [{ id: 'task_1', status: 'completed' }],
      dispatches: [{ id: 'ctx_1', taskId: 'task_1', status: 'completed' }]
    })
    writeJson(path.join(dir, 'surface-parity.json'), {
      restartCompleted: true,
      restartReadyAt: '2026-12-18T12:00:00.000Z',
      latencyBudgetMs: 60_000,
      desktop: surface('2026-12-18T12:00:04.000Z'),
      mobile: surface('2026-12-18T12:00:05.000Z')
    })
    expect(failedIds(verifyC41({ candidateDir: dir }))).toEqual([
      'convergence-within-latency-budget'
    ])
  })

  it('C5.1: a nested delegated decision fails even when the top level says false', () => {
    const dir = makeTempDir('kp-adv-c51-')
    writeJson(path.join(dir, 'listening-intent.json'), {
      delegated: false,
      decision: {
        action: 'propose',
        delegated: true,
        evidence: [1, 1],
        tip: {
          reason: 'Speaker asked for a worker.',
          draft: 'Delegate a worker to fix the failing auth test.',
          task: 'Fix the failing auth test in src/auth/session.test.ts.'
        }
      }
    })
    const dbPath = dispatchDb(makeTempDir('kp-adv-c51-db-'), [])
    expect(failedIds(verifyC51({ candidateDir: dir, dbPath }))).toEqual(['intent-action-propose'])
  })

  it('C5.2: a dispatch made before the Delegate click or without the auth test context fails', () => {
    const proposal = 'Fix the failing token expiry test and run the auth test suite.'
    const dir = makeTempDir('kp-adv-c52-')
    writeJson(path.join(dir, 'delegation-state.json'), {
      proposal: { id: 'intent_c52', task: proposal },
      ownerDelegateClick: {
        actor: 'owner',
        action: 'delegate',
        intentId: 'intent_c52',
        clickedAt: '2026-12-18T14:00:05.000Z',
        referencedContext: ['auth']
      }
    })
    const dbPath = dispatchDb(
      makeTempDir('kp-adv-c52-db-'),
      [
        {
          id: 'ctx_c52',
          taskId: 'task_c52',
          status: 'dispatched',
          createdAt: '2026-12-18 14:00:01',
          briefContext: '{}'
        }
      ],
      `CREATE TABLE tasks (id TEXT, task_title TEXT, spec TEXT, status TEXT, created_at TEXT);
       INSERT INTO tasks VALUES ('task_c52', 'Fix auth', '${proposal}', 'dispatched', '2026-12-18 14:00:01');`
    )
    expect(failedIds(verifyC52({ candidateDir: dir, dbPath }))).toEqual([
      'dispatch-after-delegate-click',
      'worker-inherits-file-context'
    ])
  })

  it('C5.3: an observer artifact cannot relax the pinned marker, color or click count', () => {
    const dir = makeTempDir('kp-adv-c53-')
    const state = {
      instance: 'inst-1',
      pid: 4100,
      ack: 'nonce-1',
      count: 0,
      returns: 1,
      text: 'anything',
      submittedText: 'anything',
      decoyText: 'untouched',
      combo: 'Red',
      clickedColor: 'Red'
    }
    writeJson(path.join(dir, 'observer-result.json'), {
      observerSource: 'independent-process-scope',
      prepared: true,
      nonce: 'nonce-1',
      expected: { text: 'anything', color: 'Red', minClicks: 0 },
      initial_state: { ...state, seq: 1, text: '', submittedText: null },
      final_state: { ...state, seq: 9 },
      observation: {
        n_samples: 5,
        sentinel_lost_focus: false,
        target_raised: false,
        target_activated: false,
        pointer_moved: false,
        clipboard_changed: false
      },
      sentinel_before: { pid: 4101 },
      sentinel_after: { pid: 4101 },
      api_errors: [],
      verdict: 'completed'
    })
    expect(failedIds(verifyC53({ candidateDir: dir }))).toEqual(['observer-dom-end-state-verified'])
  })
})
