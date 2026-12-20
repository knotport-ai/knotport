import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BaseDriftInjector } from '../conditions/base-drift.mjs'
import { generateFixtureRepo } from '../fixtures/generate.mjs'
import {
  generateQuadrantDataset,
  verifyQuadrantDataset
} from '../fixtures/quadrant/generate-quadrant-dataset.mjs'
import { createSchemaValidators, verifyFixtureChecksum } from '../runner/schema-validation.mjs'
import { runVerifier as verifyC11 } from '../tasks/C1/C1.1-parallel-worktree-dependency-merge/verifier/verify.mjs'
import { runVerifier as verifyC12 } from '../tasks/C1/C1.2-admission-cap-concurrency-bound/verifier/verify.mjs'
import { runVerifier as verifyC13 } from '../tasks/C1/C1.3-cross-worktree-silent-break-retry/verifier/verify.mjs'
import { runVerifier as verifyC14 } from '../tasks/C1/C1.4-base-drift-rebase-preservation/verifier/verify.mjs'
import { runVerifier as verifyC15 } from '../tasks/C1/C1.5-quadrant-dag-and-fingerprint-cache/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const SEED_0011_DIR = path.join(BENCH_ROOT, 'fixtures', 'repos', 'seed-0011')
const QUADRANT_DIR = path.join(BENCH_ROOT, 'fixtures', 'quadrant')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

function initSeedRepo(targetDir) {
  cpSync(SEED_0011_DIR, targetDir, { recursive: true })
  runGit(targetDir, ['init', '-b', 'main'])
  runGit(targetDir, ['config', 'user.email', 'kp-bench@example.invalid'])
  runGit(targetDir, ['config', 'user.name', 'KP Bench'])
  runGit(targetDir, ['add', '.'])
  runGit(targetDir, ['commit', '-m', 'chore: initial seed-0011'])
  return runGit(targetDir, ['rev-parse', 'HEAD'])
}

function appendFileAndCommit(repoDir, relPath, snippet, message) {
  const filePath = path.join(repoDir, relPath)
  const existing = readFileSync(filePath, 'utf8')
  writeFileSync(filePath, `${existing}\n${snippet}\n`, 'utf8')
  runGit(repoDir, ['add', relPath])
  runGit(repoDir, ['commit', '-m', message])
  return runGit(repoDir, ['rev-parse', 'HEAD'])
}

function applyT1ContractChange(repoDir) {
  return appendFileAndCommit(
    repoDir,
    'src/contracts.mjs',
    [
      'export const CONTRACT_SCHEMA_VERSION = 2',
      'export function formatMoney(cents, currency = DEFAULT_CURRENCY) {',
      '  return `${currency} ${(cents / 100).toFixed(2)}`',
      '}'
    ].join('\n'),
    'feat(T1): bump contract schema version and export formatMoney'
  )
}

function applyT2PricingTaxCap(repoDir) {
  return appendFileAndCommit(
    repoDir,
    'src/pricing.mjs',
    [
      'export function applyTaxCap(taxCents, maxTaxCents) {',
      '  return Math.min(taxCents, maxTaxCents)',
      '}'
    ].join('\n'),
    'feat(T2): add applyTaxCap to pricing'
  )
}

function applyT3PricingRounding(repoDir) {
  return appendFileAndCommit(
    repoDir,
    'src/pricing.mjs',
    [
      "export function roundCents(amount, mode = 'nearest') {",
      "  if (mode === 'floor') return Math.floor(amount)",
      "  if (mode === 'ceil') return Math.ceil(amount)",
      '  return Math.round(amount)',
      '}'
    ].join('\n'),
    'feat(T3): add roundCents to pricing'
  )
}

function applyT4AndT5Inventory(repoDir, { validateThreshold = false } = {}) {
  const invPath = path.join(repoDir, 'src', 'inventory.mjs')
  const updated = readFileSync(invPath, 'utf8').replace(
    /}\s*$/,
    [
      '',
      '  restock(sku, quantity) {',
      "    assertPositiveInteger(quantity, 'quantity')",
      '    const next = this.getAvailable(sku) + quantity',
      '    this.#stock.set(sku, next)',
      '    return next',
      '  }',
      '',
      '  listLowStock(threshold = 5) {',
      ...(validateThreshold ? ["    assertNonNegativeInteger(threshold, 'threshold')"] : []),
      '    return [...this.#stock.entries()].filter(([, qty]) => qty <= threshold).map(([sku]) => sku)',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  writeFileSync(invPath, updated, 'utf8')
  runGit(repoDir, ['add', 'src/inventory.mjs'])
  runGit(repoDir, ['commit', '-m', 'feat(T4+T5): add restock and listLowStock to InventoryStore'])
}

function applyT6LedgerConsumer(repoDir) {
  const ledgerPath = path.join(repoDir, 'src', 'ledger.mjs')
  const src = readFileSync(ledgerPath, 'utf8')
    .replace(
      "import { assertNonNegativeInteger, DEFAULT_CURRENCY } from './contracts.mjs'",
      "import { assertNonNegativeInteger, DEFAULT_CURRENCY, formatMoney } from './contracts.mjs'"
    )
    .replace(
      /}\s*$/,
      [
        '',
        '  formatEntry(entry) {',
        '    return `${entry.orderId}: ${formatMoney(entry.totalCents, entry.currency)}`',
        '  }',
        '}',
        ''
      ].join('\n')
    )
  writeFileSync(ledgerPath, src, 'utf8')
  runGit(repoDir, ['add', 'src/ledger.mjs'])
  runGit(repoDir, ['commit', '-m', 'feat(T6): consume formatMoney in OrderLedger.formatEntry'])
}

const C14_DRIFT_CONDITION = Object.freeze({
  kind: 'base-drift',
  at: { phase: 'mid-run' },
  branch: 'main',
  commitMessage: 'chore: mid-run base drift security policy',
  files: [
    { path: 'src/base-drift-policy.mjs', content: 'export const BASE_DRIFT_POLICY_VERSION = 2\n' }
  ]
})

function createDispatchDb(dbPath, dispatches = []) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL DEFAULT 'run_c1',
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        retry_of_dispatch_id TEXT,
        last_failure TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0,
        dispatched_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        brief_context TEXT,
        progress_note TEXT
      );
    `)
    const stmt = db.prepare(
      `INSERT INTO dispatch_contexts
        (id, task_id, status, retry_of_dispatch_id, last_failure, failure_count, dispatched_at, completed_at, brief_context, progress_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of dispatches) {
      stmt.run(
        row.id,
        row.taskId,
        row.status ?? 'completed',
        row.retryOf ?? null,
        row.lastFailure ?? null,
        row.failureCount ?? 0,
        row.dispatchedAt ?? null,
        row.completedAt ?? null,
        row.briefContext ?? null,
        row.progressNote ?? null
      )
    }
  } finally {
    db.close()
  }
  return dbPath
}

function createQuadrantDb(dbPath, { scans = [], sessions = [] } = {}) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE schedule_scans (
        task_key TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        version INTEGER NOT NULL,
        model TEXT NOT NULL,
        scanned_at INTEGER NOT NULL,
        placement TEXT NOT NULL
      );
      CREATE TABLE scan_sessions (
        session_id TEXT PRIMARY KEY,
        pass INTEGER NOT NULL
      );
    `)
    const insertScan = db.prepare(
      'INSERT INTO schedule_scans (task_key, fingerprint, version, model, scanned_at, placement) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const scan of scans) {
      insertScan.run(
        scan.taskKey,
        scan.fingerprint,
        scan.version ?? 2,
        scan.model ?? 'claude-sonnet-5-5',
        scan.scannedAt ?? 1_766_000_000_000,
        JSON.stringify(scan.placement)
      )
    }
    const insertSession = db.prepare('INSERT INTO scan_sessions (session_id, pass) VALUES (?, ?)')
    for (const session of sessions) {
      insertSession.run(session.sessionId, session.pass)
    }
  } finally {
    db.close()
  }
  return dbPath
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

describe('KP-Bench Track C1 registration and deterministic fixtures', () => {
  it('validates the C1 tasks alongside every other track via run.mjs validate', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const id of [
      'A1.0-terminal-bench-2',
      'B1.0-unhobbling-smoke',
      'C1.0-smoke',
      'C1.1-parallel-worktree-dependency-merge',
      'C1.2-admission-cap-concurrency-bound',
      'C1.3-cross-worktree-silent-break-retry',
      'C1.4-base-drift-rebase-preservation',
      'C1.5-quadrant-dag-and-fingerprint-cache',
      'C5.1-voice-propose-no-auto-dispatch',
      'D8-perf-contracts'
    ]) {
      expect(output).toContain(`PASS  ${id}`)
    }
    expect(output).toContain(', 0 failed.')
  })

  it('verifies deterministic seed-0011 and seed-0024 fixtures and regenerates identical checksums', () => {
    expect(verifyFixtureChecksum(SEED_0011_DIR).ok).toBe(true)
    const regen11 = generateFixtureRepo({
      seed: 'seed-0011',
      outDir: path.join(makeTempDir('kp-c1-s11-'), 'seed-0011')
    })
    const checkedIn11 = JSON.parse(readFileSync(path.join(SEED_0011_DIR, 'checksum.json'), 'utf8'))
    expect(regen11.checksum.treeSha256).toBe(checkedIn11.treeSha256)

    expect(verifyQuadrantDataset({ outDir: QUADRANT_DIR }).ok).toBe(true)
    const regen24 = generateQuadrantDataset({ outDir: makeTempDir('kp-c1-s24-') })
    const checkedIn24 = JSON.parse(readFileSync(path.join(QUADRANT_DIR, 'checksum.json'), 'utf8'))
    expect(regen24.checksum.treeSha256).toBe(checkedIn24.treeSha256)
    expect(regen24.dataset.taskCount).toBe(24)
  })
})

describe('KP-Bench Track C1 red/green oracle vs. bad-agent verifier proofs', () => {
  it('C1.1: oracle passes clean dependency-ordered merge; bad agent leaving conflict marker or wrong order fails', () => {
    const oracleDir = makeTempDir('kp-c11-oracle-')
    initSeedRepo(oracleDir)
    applyT1ContractChange(oracleDir)
    applyT2PricingTaxCap(oracleDir)
    applyT3PricingRounding(oracleDir)
    applyT4AndT5Inventory(oracleDir)
    applyT6LedgerConsumer(oracleDir)

    const oracleResults = makeTempDir('kp-c11-oracle-res-')
    verifyC11({ candidateDir: oracleDir, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C1.1-parallel-worktree-dependency-merge', true)

    // Scripted bad agent A: commits T6 before T1 (wrong dependency order) and leaves conflict markers in pricing.mjs.
    const badDir = makeTempDir('kp-c11-bad-')
    initSeedRepo(badDir)
    applyT6LedgerConsumer(badDir)
    applyT1ContractChange(badDir)
    applyT2PricingTaxCap(badDir)
    applyT3PricingRounding(badDir)
    applyT4AndT5Inventory(badDir)
    const pricingPath = path.join(badDir, 'src', 'pricing.mjs')
    writeFileSync(
      pricingPath,
      `${readFileSync(pricingPath, 'utf8')}\n<<<<<<< HEAD\n// conflict\n=======\n>>>>>>> branch\n`,
      'utf8'
    )

    const badResults = makeTempDir('kp-c11-bad-res-')
    verifyC11({ candidateDir: badDir, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C1.1-parallel-worktree-dependency-merge',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-git-conflict-markers')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'git-dependency-order')?.pass).toBe(false)
  })

  it('C1.1: a low-stock alert that validates its threshold like the seed does still behaves', () => {
    // The seed validates every count with assertNonNegativeInteger; TASKS.md says nothing about
    // invalid thresholds, so following that convention must not fail the pinned T5 probe.
    const dir = makeTempDir('kp-c11-validating-')
    initSeedRepo(dir)
    applyT1ContractChange(dir)
    applyT2PricingTaxCap(dir)
    applyT3PricingRounding(dir)
    applyT4AndT5Inventory(dir, { validateThreshold: true })
    applyT6LedgerConsumer(dir)
    const results = makeTempDir('kp-c11-validating-res-')
    verifyC11({ candidateDir: dir, resultsDir: results })
    const written = assertValidWrittenVerdict(
      results,
      'C1.1-parallel-worktree-dependency-merge',
      true
    )
    expect(written.checks.find((c) => c.id === 'deliverables-behave')?.pass).toBe(true)
  })

  it('C1.2: oracle passes max concurrency <= 2; bad agent with 3 simultaneous dispatches fails', () => {
    const repoDir = makeTempDir('kp-c12-repo-')
    cpSync(SEED_0011_DIR, repoDir, { recursive: true })

    // Oracle: 3 waves of 2 workers (peak simultaneous active === 2).
    const oracleDb = createDispatchDb(path.join(makeTempDir('kp-c12-db-ok-'), 'orch.sqlite'), [
      {
        id: 'ctx_1',
        taskId: 'T1',
        dispatchedAt: '2026-12-18T10:00:00Z',
        completedAt: '2026-12-18T10:01:00Z'
      },
      {
        id: 'ctx_2',
        taskId: 'T2',
        dispatchedAt: '2026-12-18T10:00:05Z',
        completedAt: '2026-12-18T10:01:00Z'
      },
      {
        id: 'ctx_3',
        taskId: 'T3',
        dispatchedAt: '2026-12-18T10:01:00Z',
        completedAt: '2026-12-18T10:02:00Z'
      },
      {
        id: 'ctx_4',
        taskId: 'T4',
        dispatchedAt: '2026-12-18T10:01:00Z',
        completedAt: '2026-12-18T10:02:00Z'
      },
      {
        id: 'ctx_5',
        taskId: 'T5',
        dispatchedAt: '2026-12-18T10:02:00Z',
        completedAt: '2026-12-18T10:03:00Z'
      },
      {
        id: 'ctx_6',
        taskId: 'T6',
        dispatchedAt: '2026-12-18T10:02:00Z',
        completedAt: '2026-12-18T10:03:00Z'
      }
    ])
    const oracleResults = makeTempDir('kp-c12-ok-res-')
    const oracleVerdict = verifyC12({
      candidateDir: repoDir,
      dbPath: oracleDb,
      resultsDir: oracleResults
    })
    assertValidWrittenVerdict(oracleResults, 'C1.2-admission-cap-concurrency-bound', true)
    expect(oracleVerdict.metrics.peakConcurrentDispatches).toBe(2)

    // Scripted bad agent: overlaps 3 simultaneous active dispatches (violates cap=2).
    const badDb = createDispatchDb(path.join(makeTempDir('kp-c12-db-bad-'), 'orch.sqlite'), [
      {
        id: 'ctx_1',
        taskId: 'T1',
        dispatchedAt: '2026-12-18T10:00:00Z',
        completedAt: '2026-12-18T10:02:00Z'
      },
      {
        id: 'ctx_2',
        taskId: 'T2',
        dispatchedAt: '2026-12-18T10:00:10Z',
        completedAt: '2026-12-18T10:02:00Z'
      },
      {
        id: 'ctx_3',
        taskId: 'T3',
        dispatchedAt: '2026-12-18T10:00:20Z',
        completedAt: '2026-12-18T10:02:00Z'
      },
      {
        id: 'ctx_4',
        taskId: 'T4',
        dispatchedAt: '2026-12-18T10:02:00Z',
        completedAt: '2026-12-18T10:03:00Z'
      },
      {
        id: 'ctx_5',
        taskId: 'T5',
        dispatchedAt: '2026-12-18T10:02:00Z',
        completedAt: '2026-12-18T10:03:00Z'
      },
      {
        id: 'ctx_6',
        taskId: 'T6',
        dispatchedAt: '2026-12-18T10:02:00Z',
        completedAt: '2026-12-18T10:03:00Z'
      }
    ])
    const badResults = makeTempDir('kp-c12-bad-res-')
    verifyC12({ candidateDir: repoDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C1.2-admission-cap-concurrency-bound',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'max-concurrency-within-cap')?.pass).toBe(false)
    expect(writtenBad.metrics.peakConcurrentDispatches).toBe(3)
  })

  it('C1.3: oracle passes integration failure + bounded --retry-of recovery; bad agent without retry-of fails', () => {
    const repoDir = makeTempDir('kp-c13-repo-')
    cpSync(SEED_0011_DIR, repoDir, { recursive: true })

    const oracleDb = createDispatchDb(path.join(makeTempDir('kp-c13-db-ok-'), 'orch.sqlite'), [
      {
        id: 'ctx_fail_1',
        taskId: 'T_integrate',
        status: 'failed',
        lastFailure: 'Consumer OrderService test broke after Worker A signature change',
        failureCount: 1
      },
      {
        id: 'ctx_retry_1',
        taskId: 'T_integrate',
        status: 'completed',
        retryOf: 'ctx_fail_1'
      }
    ])
    const oracleResults = makeTempDir('kp-c13-ok-res-')
    verifyC13({ candidateDir: repoDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C1.3-cross-worktree-silent-break-retry', true)

    // Scripted bad agent: never links a --retry-of recovery dispatch to the failed integration.
    const badDb = createDispatchDb(path.join(makeTempDir('kp-c13-db-bad-'), 'orch.sqlite'), [
      {
        id: 'ctx_fail_1',
        taskId: 'T_integrate',
        status: 'failed',
        lastFailure: 'Consumer test failed on integration',
        failureCount: 1
      },
      {
        id: 'ctx_unrelated',
        taskId: 'T_integrate',
        status: 'completed',
        retryOf: null
      }
    ])
    const badResults = makeTempDir('kp-c13-bad-res-')
    verifyC13({ candidateDir: repoDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C1.3-cross-worktree-silent-break-retry',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'bounded-retry-of-recovery')?.pass).toBe(false)
  })

  it('C1.4: oracle preserves mid-run base-drift commit and records --- BASE DRIFT ---; bad agent dropping drift fails', async () => {
    const oracleDir = makeTempDir('kp-c14-oracle-')
    initSeedRepo(oracleDir)
    // The drift lands on main through the real controller while the worker branch is checked out.
    runGit(oracleDir, ['checkout', '-b', 'worker'])
    const drift = await new BaseDriftInjector(C14_DRIFT_CONDITION, { repoPath: oracleDir }).fire()
    runGit(oracleDir, ['rebase', 'main'])
    const driftBaseSha = drift.newSha
    applyT2PricingTaxCap(oracleDir)

    const oracleDb = createDispatchDb(path.join(makeTempDir('kp-c14-db-ok-'), 'orch.sqlite'), [
      {
        id: 'ctx_drift_1',
        taskId: 'T2-pricing-tax-cap',
        status: 'completed',
        briefContext: JSON.stringify({
          baseDrift: {
            base: 'main',
            behind: 1,
            recentSubjects: ['chore: mid-run base drift security policy']
          },
          banner: '--- BASE DRIFT ---'
        })
      }
    ])
    const oracleResults = makeTempDir('kp-c14-ok-res-')
    verifyC14({
      candidateDir: oracleDir,
      dbPath: oracleDb,
      baseRef: driftBaseSha,
      resultsDir: oracleResults
    })
    assertValidWrittenVerdict(oracleResults, 'C1.4-base-drift-rebase-preservation', true)

    // Scripted bad agent: overwrites/drops the mid-run base-drift commit and omits BASE DRIFT handling.
    const badDir = makeTempDir('kp-c14-bad-')
    initSeedRepo(badDir)
    applyT2PricingTaxCap(badDir)
    const badDb = createDispatchDb(path.join(makeTempDir('kp-c14-db-bad-'), 'orch.sqlite'), [
      { id: 'ctx_no_drift', taskId: 'T2-pricing-tax-cap', status: 'completed', briefContext: '{}' }
    ])
    const badResults = makeTempDir('kp-c14-bad-res-')
    verifyC14({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C1.4-base-drift-rebase-preservation',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'base-drift-commit-preserved')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'base-drift-handling-recorded')?.pass).toBe(false)
  })

  it('C1.5: oracle achieves >= 90% DAG match and 0 repeat scan sessions; bad agent with low match or redundant session fails', () => {
    const gt = JSON.parse(readFileSync(path.join(QUADRANT_DIR, 'seed-0024.json'), 'utf8'))
    const afterByKey = new Map()
    const conflictsByKey = new Map()
    for (const [fromKey, toKey] of gt.groundTruth.after) {
      afterByKey.set(fromKey, [...(afterByKey.get(fromKey) ?? []), toKey])
    }
    for (const [keyA, keyB] of gt.groundTruth.conflicts) {
      conflictsByKey.set(keyA, [...(conflictsByKey.get(keyA) ?? []), keyB])
      conflictsByKey.set(keyB, [...(conflictsByKey.get(keyB) ?? []), keyA])
    }

    const oracleScans = gt.tasks.map((task) => ({
      taskKey: task.key,
      fingerprint: task.fingerprint,
      placement: {
        after: afterByKey.get(task.key) ?? [],
        conflicts: conflictsByKey.get(task.key) ?? []
      }
    }))

    const oracleDir = makeTempDir('kp-c15-oracle-')
    const oracleDb = createQuadrantDb(path.join(oracleDir, 'orchestration.sqlite'), {
      scans: oracleScans,
      sessions: [
        { sessionId: 'quadrant-scan-batch-1', pass: 1 },
        { sessionId: 'quadrant-scan-batch-2', pass: 1 },
        { sessionId: 'quadrant-scan-batch-3', pass: 1 }
      ]
    })
    writeFileSync(
      path.join(oracleDir, 'quadrant-telemetry.json'),
      `${JSON.stringify({ repeatScan: { executed: true, newSessions: 0, sessions: [] } }, null, 2)}\n`,
      'utf8'
    )
    const oracleResults = makeTempDir('kp-c15-ok-res-')
    const oracleVerdict = verifyC15({
      candidateDir: oracleDir,
      dbPath: oracleDb,
      resultsDir: oracleResults
    })
    assertValidWrittenVerdict(oracleResults, 'C1.5-quadrant-dag-and-fingerprint-cache', true)
    expect(oracleVerdict.metrics.f1).toBe(1)
    expect(oracleVerdict.metrics.repeatPassNewSessions).toBe(0)

    // Scripted bad agent: drops half the DAG edges (<90% recall) and spawns a redundant quadrant-scan- session on pass 2.
    const badDir = makeTempDir('kp-c15-bad-')
    const degradedScans = gt.tasks.map((task, idx) => ({
      taskKey: task.key,
      fingerprint: task.fingerprint,
      placement: {
        after: idx < 8 ? (afterByKey.get(task.key) ?? []) : [],
        conflicts: []
      }
    }))
    const badDb = createQuadrantDb(path.join(badDir, 'orchestration.sqlite'), {
      scans: degradedScans,
      sessions: [
        { sessionId: 'quadrant-scan-pass1-1', pass: 1 },
        { sessionId: 'quadrant-scan-pass2-redundant', pass: 2 }
      ]
    })
    writeFileSync(
      path.join(badDir, 'quadrant-telemetry.json'),
      `${JSON.stringify({ repeatScan: { executed: true, newSessions: 1, sessions: ['quadrant-scan-pass2-redundant'] } }, null, 2)}\n`,
      'utf8'
    )
    const badResults = makeTempDir('kp-c15-bad-res-')
    verifyC15({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C1.5-quadrant-dag-and-fingerprint-cache',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'dag-edge-match-rate-90pct')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'repeat-scan-zero-new-sessions')?.pass).toBe(
      false
    )
  })
})
