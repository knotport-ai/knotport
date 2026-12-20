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
import {
  makeTempDir,
  removeTempDirs,
  writeJson,
  failedIds,
  dispatchDb
} from './track-c-adversarial-helpers.mjs'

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

const DRIFT_HANDLED_ROW = {
  id: 'ctx_drift',
  briefContext: '--- BASE DRIFT --- main moved 1 commit'
}

afterEach(removeTempDirs)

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
      'benchmarks/kp-bench/runner/sqlite-readonly.mjs',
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
