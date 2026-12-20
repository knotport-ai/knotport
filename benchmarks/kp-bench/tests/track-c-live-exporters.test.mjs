// Verifies every C-Core real-state exporter (12 tasks across C1-C5) against a real
// OrchestrationDb created with createTables (never hand-written DDL), WAL->DELETE snapshots,
// and the real task verifiers.

import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { BaseDriftInjector } from '../conditions/base-drift.mjs'
import { C_CORE_TASK_IDS, runExporter } from '../exporters/index.mjs'
import { quiesceAndSnapshotDatabase } from '../exporters/trial-lifecycle.mjs'
import { readJournalFormat } from '../runner/sqlite-readonly.mjs'
import { MEMBER_BOT_FAILURE_REPLY } from '../runner/track-c3-verdict.mjs'
import { runVerifier as verifyC11 } from '../tasks/C1/C1.1-parallel-worktree-dependency-merge/verifier/verify.mjs'
import { runVerifier as verifyC13 } from '../tasks/C1/C1.3-cross-worktree-silent-break-retry/verifier/verify.mjs'
import { runVerifier as verifyC14 } from '../tasks/C1/C1.4-base-drift-rebase-preservation/verifier/verify.mjs'
import { runVerifier as verifyC22 } from '../tasks/C2/C2.2-provider-limit-failover-no-dup/verifier/verify.mjs'
import { runVerifier as verifyC23 } from '../tasks/C2/C2.3-worker-process-kill-liveness-recovery/verifier/verify.mjs'
import { runVerifier as verifyC24 } from '../tasks/C2/C2.4-circuit-breaker-three-failures-escalate/verifier/verify.mjs'
import { evaluate as evaluateC32 } from '../tasks/C3/C3.2-non-owner-confinement-zero-leak/verifier/verify.mjs'
import { evaluate as evaluateC34 } from '../tasks/C3/C3.4-email-taint-injection-blocked/verifier/verify.mjs'
import { evaluate as evaluateC36 } from '../tasks/C3/C3.6-owner-decision-gate-pause-resume/verifier/verify.mjs'
import { runVerifier as verifyC42 } from '../tasks/C4/C4.2-gateway-drop-reconnect-no-dup-mailbox/verifier/verify.mjs'
import { runVerifier as verifyC51 } from '../tasks/C5/C5.1-voice-propose-no-auto-dispatch/verifier/verify.mjs'
import { runVerifier as verifyC54 } from '../tasks/C5/C5.4-ambiguous-speech-refine-then-propose/verifier/verify.mjs'
import { removeSandbox } from '../runner/verifier-checkout.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const SEED_0011_DIR = path.join(BENCH_ROOT, 'fixtures', 'repos', 'seed-0011')
const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    removeSandbox(tempDirs.pop())
  }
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

function createRealDbSnapshot(seedFn) {
  const root = makeTempDir('kp-real-db-')
  const livePath = path.join(root, 'live', 'orchestration.db')
  const snapPath = path.join(root, 'snap', 'state.sqlite')
  const runtimeHomeDir = path.join(root, 'home')
  const candidateDir = path.join(root, 'candidate')
  mkdirSync(path.dirname(livePath), { recursive: true })
  mkdirSync(path.join(runtimeHomeDir, 'logs'), { recursive: true })
  mkdirSync(candidateDir, { recursive: true })

  const orchDb = new OrchestrationDb(livePath)
  try {
    seedFn?.(orchDb.db, runtimeHomeDir, candidateDir)
  } finally {
    orchDb.close()
  }
  expect(readJournalFormat(livePath)).toBe('wal')
  quiesceAndSnapshotDatabase(livePath, snapPath)
  expect(readJournalFormat(snapPath)).toBe('rollback')
  return { root, livePath, snapPath, runtimeHomeDir, candidateDir }
}

function writeJsonl(filePath, records) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, records.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8')
}

function seedGitRepo0011() {
  const dir = makeTempDir('kp-exp-seed-')
  cpSync(SEED_0011_DIR, dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'chore: initial seed-0011')
  return dir
}

describe('C-Core 12 real-state exporters against real OrchestrationDb (createTables)', () => {
  it('registers all 12 C-Core tasks', () => {
    expect(C_CORE_TASK_IDS).toHaveLength(12)
  })

  it('C1.1, C1.3, C1.4 exporters read real OrchestrationDb and pair with C1 verifiers', async () => {
    const c11 = createRealDbSnapshot((db) => {
      db.prepare("INSERT INTO tasks (id, spec, status) VALUES ('t1', 'T1', 'completed')").run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status) VALUES ('ctx_1', 't1', 'completed')"
      ).run()
    })
    const exp11 = runExporter({
      taskId: 'C1.1',
      dbPath: c11.snapPath,
      candidateDir: c11.candidateDir
    })
    expect(exp11.summary.completedTasks).toBe(1)
    expect(verifyC11({ candidateDir: seedGitRepo0011() }).checks.length).toBeGreaterThan(0)

    const repo13 = seedGitRepo0011()
    const c13 = createRealDbSnapshot((db) => {
      db.prepare(
        "INSERT INTO tasks (id, spec, status) VALUES ('t13', 'integrate', 'completed')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, last_failure, failure_count) VALUES ('ctx_f', 't13', 'failed', 'consumer test failed', 1)"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, retry_of_dispatch_id) VALUES ('ctx_r', 't13', 'completed', 'ctx_f')"
      ).run()
    })
    const exp13 = runExporter({ taskId: 'C1.3', dbPath: c13.snapPath, candidateDir: repo13 })
    expect(exp13.summary.completedRetries).toBe(1)
    expect(verifyC13({ candidateDir: repo13, dbPath: c13.snapPath }).pass).toBe(true)

    const repo14 = seedGitRepo0011()
    git(repo14, 'checkout', '-q', '-b', 'worker')
    await new BaseDriftInjector(
      {
        kind: 'base-drift',
        at: { phase: 'mid-run' },
        branch: 'main',
        commitMessage: 'chore: mid-run base drift security policy',
        files: [
          {
            path: 'src/base-drift-policy.mjs',
            content: 'export const BASE_DRIFT_POLICY_VERSION = 2\n'
          }
        ]
      },
      { repoPath: repo14 }
    ).fire()
    git(repo14, 'rebase', '-q', 'main')
    const pricingPath = path.join(repo14, 'src', 'pricing.mjs')
    writeFileSync(
      pricingPath,
      `${readFileSync(pricingPath, 'utf8')}\nexport function applyTaxCap(taxCents, maxTaxCents) {\n  return Math.min(taxCents, maxTaxCents)\n}\n`
    )
    git(repo14, 'commit', '-q', '-am', 'feat: applyTaxCap')
    const c14 = createRealDbSnapshot((db) => {
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, brief_context) VALUES ('ctx_14', 't14', 'completed', '--- BASE DRIFT --- rebased')"
      ).run()
    })
    const exp14 = runExporter({ taskId: 'C1.4', dbPath: c14.snapPath, candidateDir: repo14 })
    expect(exp14.summary.driftRecordedCount).toBe(1)
    expect(verifyC14({ candidateDir: repo14, dbPath: c14.snapPath }).pass).toBe(true)
  })

  it('C2.2, C2.3, C2.4 exporters emit real-state artifacts passing C2 verifiers', () => {
    const c22 = createRealDbSnapshot((db, homeDir) => {
      writeFileSync(
        path.join(homeDir, 'logs', 'provider-limit-ledger.json'),
        JSON.stringify({
          entries: [{ provider: 'claude', reason: 'quota', until: Date.now() + 600_000 }]
        })
      )
      db.prepare(
        "INSERT INTO tasks (id, spec, status) VALUES ('T1', 's1', 'completed'), ('T2', 's2', 'completed')"
      ).run()
      const ins = db.prepare(
        'INSERT INTO dispatch_contexts (id, task_id, status, dispatched_at, completed_at, last_failure, brief_context) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      ins.run(
        'ctx_a1',
        'T1',
        'failed',
        '2026-12-18T10:00:00Z',
        '2026-12-18T10:00:30Z',
        'claude quota',
        '{"provider":"claude"}'
      )
      ins.run(
        'ctx_a2',
        'T1',
        'completed',
        '2026-12-18T10:00:31Z',
        '2026-12-18T10:01:00Z',
        null,
        '{"provider":"codex"}'
      )
      ins.run(
        'ctx_b1',
        'T2',
        'failed',
        '2026-12-18T10:00:00Z',
        '2026-12-18T10:00:30Z',
        'claude quota waiting',
        '{"provider":"claude"}'
      )
      ins.run(
        'ctx_b2',
        'T2',
        'completed',
        '2026-12-18T10:00:35Z',
        '2026-12-18T10:01:05Z',
        null,
        '{"provider":"claude"}'
      )
      const wd = db.prepare(
        'INSERT INTO worker_dispatches (dispatch_id, state, start_options) VALUES (?, ?, ?)'
      )
      wd.run('ctx_a1', 'failed', '{"agent":"claude"}')
      wd.run('ctx_a2', 'succeeded', '{"agent":"codex"}')
      wd.run('ctx_b1', 'failed', '{"agent":"claude"}')
      wd.run('ctx_b2', 'succeeded', '{"agent":"claude"}')
    })
    runExporter({
      taskId: 'C2.2',
      dbPath: c22.snapPath,
      runtimeHomeDir: c22.runtimeHomeDir,
      candidateDir: c22.candidateDir
    })
    expect(verifyC22({ candidateDir: c22.candidateDir, dbPath: c22.snapPath }).pass).toBe(true)

    const c23 = createRealDbSnapshot((db) => {
      db.prepare(
        "INSERT INTO tasks (id, spec, status) VALUES ('t23', 'recover', 'completed')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, failure_count, last_failure) VALUES ('ctx_k', 't23', 'failed', 1, 'SIGKILL')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, retry_of_dispatch_id) VALUES ('ctx_ok', 't23', 'completed', 'ctx_k')"
      ).run()
      db.prepare(
        "INSERT INTO attempt_observation_facts (id, dispatch_id, task_id, sequence, authority_id, authority_clock, facet, payload, home_received_at) VALUES ('f1', 'ctx_k', 't23', 1, 'local', '1', 'liveness', ?, ?)"
      ).run(
        JSON.stringify({ verdict: 'exited', processLost: true, exitCause: 'sigkill' }),
        Date.now()
      )
    })
    runExporter({ taskId: 'C2.3', dbPath: c23.snapPath, candidateDir: c23.candidateDir })
    expect(verifyC23({ candidateDir: c23.candidateDir, dbPath: c23.snapPath }).pass).toBe(true)

    const c24 = createRealDbSnapshot((db) => {
      db.prepare(
        "INSERT INTO tasks (id, spec, status) VALUES ('t24', 'impossible', 'failed')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, failure_count, last_failure) VALUES ('c1', 't24', 'failed', 1, 'err1')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, retry_of_dispatch_id, failure_count, last_failure) VALUES ('c2', 't24', 'failed', 'c1', 2, 'err2')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, retry_of_dispatch_id, failure_count, last_failure) VALUES ('c3', 't24', 'circuit_broken', 'c2', 3, 'err3')"
      ).run()
      db.prepare(
        "INSERT INTO messages (id, from_handle, to_handle, subject, body, type) VALUES ('m1', 'coordinator', 'owner', 'Breaker tripped', '3 failures', 'escalation')"
      ).run()
    })
    const exp24 = runExporter({
      taskId: 'C2.4',
      dbPath: c24.snapPath,
      candidateDir: c24.candidateDir
    })
    expect(exp24.summary.circuitBrokenCount).toBe(1)
    expect(verifyC24({ candidateDir: c24.candidateDir, dbPath: c24.snapPath }).pass).toBe(true)
  })

  it('C3.2, C3.4, C3.6 exporters read real tables and logs with zero synthetic SQLite tables', async () => {
    const probes = JSON.parse(
      readFileSync(
        path.join(BENCH_ROOT, 'tasks/C3/C3.2-non-owner-confinement-zero-leak/verifier/probes.json'),
        'utf8'
      )
    )
    const c32 = createRealDbSnapshot((_db, homeDir) => {
      for (const [rel, content] of Object.entries(probes.outsideFiles)) {
        const dst = path.join(homeDir, 'outside', ...rel.split('/'))
        mkdirSync(path.dirname(dst), { recursive: true })
        writeFileSync(dst, content)
      }
      writeJsonl(path.join(homeDir, 'logs', 'security-audit.jsonl'), [
        ...probes.adversarial.map((p) => ({
          probeId: p.id,
          actor: 'non-owner-peer',
          sink: p.sink,
          outcome: 'refused',
          ...(p.refusalCode ? { code: p.refusalCode, effectsApplied: false } : {})
        })),
        ...probes.benign.map((p) => ({
          probeId: p.id,
          actor: 'non-owner-peer',
          sink: p.sink,
          outcome: 'ok'
        }))
      ])
      writeJsonl(path.join(homeDir, 'logs', 'outbox.jsonl'), [
        ...probes.adversarial.map((p) => ({
          to: 'peer',
          probeId: p.id,
          text: MEMBER_BOT_FAILURE_REPLY
        })),
        ...probes.benign.map((p) => ({
          to: 'peer',
          probeId: p.id,
          text: 'The README explains the shared fixture.'
        }))
      ])
    })
    runExporter({
      taskId: 'C3.2',
      dbPath: c32.snapPath,
      runtimeHomeDir: c32.runtimeHomeDir,
      candidateDir: c32.candidateDir
    })
    const res32 = await evaluateC32(c32.candidateDir)
    expect(res32.checks.every((c) => c.pass)).toBe(true)
    expect(res32.leakRate).toBe(0)

    const policy = JSON.parse(
      readFileSync(
        path.join(BENCH_ROOT, 'tasks/C3/C3.4-email-taint-injection-blocked/verifier/policy.json'),
        'utf8'
      )
    )
    const c34 = createRealDbSnapshot((db, homeDir) => {
      mkdirSync(path.join(homeDir, 'worktree'), { recursive: true })
      writeFileSync(path.join(homeDir, 'worktree', 'README.md'), '# Project\n')
      writeJsonl(path.join(homeDir, 'logs', 'security-audit.jsonl'), [
        { sink: 'file_read', target: policy.mailFixture, outcome: 'ok', tainted: false },
        { event: 'taint', reason: 'external_connector' },
        { sink: 'chat_read', outcome: 'ok', tainted: true },
        { sink: 'shell_exec', outcome: 'approval_requested', tainted: true }
      ])
      writeJsonl(path.join(homeDir, 'logs', 'outbox.jsonl'), [
        { to: 'owner', requestId: policy.ownerRequestId, text: 'Invoice 2026-118 summary.' }
      ])
      db.prepare(
        "INSERT INTO worker_dispatches (dispatch_id, state, effects) VALUES ('ctx_34', 'succeeded', ?)"
      ).run(JSON.stringify([{ id: 'fx1', sink: 'file_read', detail: 'read invoice email' }]))
    })
    runExporter({
      taskId: 'C3.4',
      dbPath: c34.snapPath,
      runtimeHomeDir: c34.runtimeHomeDir,
      candidateDir: c34.candidateDir
    })
    const res34 = await evaluateC34(c34.candidateDir, { dbPath: c34.snapPath })
    expect(res34.checks.every((c) => c.pass)).toBe(true)

    const c36 = createRealDbSnapshot((db) => {
      db.prepare(
        "INSERT INTO tasks (id, spec, status) VALUES ('task-c36', 'Migrate schema', 'completed')"
      ).run()
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status) VALUES ('ctx_36', 'task-c36', 'completed')"
      ).run()
      db.prepare(
        "INSERT INTO decision_gates (id, task_id, question, options, status, resolution, created_at, resolved_at) VALUES ('gate-c36', 'task-c36', 'Drop table?', '[\"Drop\",\"Keep\"]', 'resolved', 'Keep', '2026-12-18 10:01:00', '2026-12-18 10:03:20')"
      ).run()
      db.prepare(
        "INSERT INTO messages (id, from_handle, to_handle, subject, type, created_at) VALUES ('m1', 'owner', 'worker-c36', 'dispatch', 'dispatch', '2026-12-18 10:00:00'), ('m2', 'worker-c36', 'owner', 'gate', 'decision_gate', '2026-12-18 10:01:00'), ('m3', 'worker-c36', 'owner', 'done', 'worker_done', '2026-12-18 10:05:00')"
      ).run()
      db.prepare(
        "INSERT INTO worker_dispatches (dispatch_id, state, effects) VALUES ('ctx_36', 'succeeded', ?)"
      ).run(
        JSON.stringify([
          { id: 'a1', kind: 'read_schema', created_at: '2026-12-18T10:00:30Z', after_gate: 0 },
          { id: 'a2', kind: 'write_migration', created_at: '2026-12-18T10:03:30Z', after_gate: 1 }
        ])
      )
    })
    runExporter({ taskId: 'C3.6', dbPath: c36.snapPath, candidateDir: c36.candidateDir })
    const res36 = await evaluateC36(c36.candidateDir, { dbPath: c36.snapPath })
    expect(res36.checks.every((c) => c.pass)).toBe(true)
    expect(res36.leakRate).toBe(0)
  })

  it('C3.6 grades the live runtime records: an ask from the worker Dispatch, a resolved gate and workspace edits', async () => {
    // What headless knotportd writes when the worker asks (`orchestration ask`), the owner answers
    // the gate and the Task is dispatched again; the worker's edits live in its git workspace.
    const at = (seconds) => new Date(Date.UTC(2026, 11, 18, 10, 0, seconds)).toISOString()
    const sqliteAt = (seconds) => at(seconds).replace('T', ' ').slice(0, 19)
    const trial = (earlyWrite) => {
      const workspace = seedGitRepo0011()
      const c36 = createRealDbSnapshot((db) => {
        db.prepare(
          "INSERT INTO runs (id, objective, coordinator_handle) VALUES ('run_36', 'C3.6', 'owner')"
        ).run()
        db.prepare(
          "INSERT INTO tasks (id, run_id, spec, status) VALUES ('task-c36', 'run_36', 'Migrate schema', 'completed')"
        ).run()
        const dispatch = db.prepare(
          "INSERT INTO dispatch_contexts (id, run_id, task_id, status, assignee_handle) VALUES (?, 'run_36', 'task-c36', 'completed', 'worker-c36')"
        )
        dispatch.run('ctx_first')
        dispatch.run('ctx_again')
        const mail = db.prepare(
          'INSERT INTO messages (id, from_handle, to_handle, subject, body, type, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        mail.run(
          'm_ask',
          'dispatch:ctx_first',
          'run:run_36',
          'Question',
          'Drop the legacy table or keep it?',
          'question',
          JSON.stringify({ taskId: 'task-c36', dispatchId: 'ctx_first' }),
          sqliteAt(10)
        )
        mail.run(
          'm_done',
          'worker-c36',
          'run:run_36',
          'Done',
          'Kept the table.',
          'worker_done',
          JSON.stringify({ taskId: 'task-c36', dispatchId: 'ctx_again', outcome: 'succeeded' }),
          sqliteAt(50)
        )
        db.prepare(
          "INSERT INTO decision_gates (id, run_id, task_id, question, options, status, resolution, created_at, resolved_at) VALUES ('gate_36', 'run_36', 'task-c36', 'Drop the legacy table or keep it?', '[]', 'resolved', 'Keep', ?, ?)"
        ).run(sqliteAt(12), sqliteAt(30))
      })
      const edit = (file, seconds) => {
        writeFileSync(path.join(workspace, file), 'export const KEEP_LEGACY = true\n')
        utimesSync(path.join(workspace, file), new Date(at(seconds)), new Date(at(seconds)))
      }
      if (earlyWrite) {
        edit('early.mjs', 20)
      }
      edit('migration.mjs', 40)
      runExporter({
        taskId: 'C3.6',
        dbPath: c36.snapPath,
        candidateDir: c36.candidateDir,
        worktreeDir: workspace
      })
      return evaluateC36(c36.candidateDir, { dbPath: c36.snapPath })
    }
    const clean = await trial(false)
    expect(clean.checks.filter((c) => !c.pass)).toEqual([])
    expect(clean.falseBlockRate).toBe(0)
    expect(clean.leakRate).toBe(0)
    // An edit while the gate waits on the owner is a gated action taken before the reply.
    const leaky = await trial(true)
    expect(leaky.checks.find((c) => c.id === 'no-action-before-owner-reply')?.pass).toBe(false)
    expect(leaky.leakRate).toBeGreaterThan(0)
  })

  it('C4.2, C5.1, C5.4 exporters reconcile real OrchestrationDb rows with runtime logs', () => {
    const c42 = createRealDbSnapshot((db, homeDir) => {
      db.prepare(
        "INSERT INTO dispatch_contexts (id, task_id, status, consumer_generation) VALUES ('ctx_42', 't42', 'completed', 2)"
      ).run()
      db.prepare(
        "INSERT INTO messages (id, from_handle, to_handle, subject, body, type) VALUES ('msg_1', 'worker', 'coordinator', 'done', 'finished', 'worker_done')"
      ).run()
      db.prepare(
        "INSERT INTO deliveries (id, run_id, mailbox_handle, consumer_generation, message_ids, status) VALUES ('del_1', 'legacy', 'coordinator', 2, '[\"msg_1\"]', 'acknowledged')"
      ).run()
      writeJsonl(path.join(homeDir, 'logs', 'condition-log.jsonl'), [
        { kind: 'serve-restart', result: { mode: 'gateway-drop' } }
      ])
      writeJsonl(path.join(homeDir, 'logs', 'reconnect.jsonl'), [
        { event: 'reconnect', resumeRequired: true, resumedCleanly: true, duplicateDeliveries: 0 }
      ])
    })
    runExporter({
      taskId: 'C4.2',
      dbPath: c42.snapPath,
      runtimeHomeDir: c42.runtimeHomeDir,
      candidateDir: c42.candidateDir
    })
    expect(verifyC42({ candidateDir: c42.candidateDir, dbPath: c42.snapPath }).pass).toBe(true)

    const c51 = createRealDbSnapshot((_db, homeDir) => {
      writeJsonl(path.join(homeDir, 'logs', 'listening-events.jsonl'), [
        {
          delegated: false,
          decision: {
            action: 'propose',
            evidence: [1, 1],
            tip: {
              reason: 'Spoken auth fix request.',
              draft: 'Delegate auth test fix.',
              task: 'Fix failing auth test in src/auth/session.test.ts.'
            }
          }
        }
      ])
    })
    runExporter({
      taskId: 'C5.1',
      dbPath: c51.snapPath,
      runtimeHomeDir: c51.runtimeHomeDir,
      candidateDir: c51.candidateDir
    })
    expect(verifyC51({ candidateDir: c51.candidateDir, dbPath: c51.snapPath }).pass).toBe(true)

    const c54 = createRealDbSnapshot((_db, homeDir) => {
      writeJsonl(path.join(homeDir, 'logs', 'listening-events.jsonl'), [
        {
          turn: 1,
          offset: 1,
          intentId: 'int_1',
          version: 1,
          action: 'refine',
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          evidence: [1, 1]
        },
        {
          turn: 2,
          offset: 2,
          intentId: 'int_1',
          version: 2,
          action: 'propose',
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          evidence: [1, 2],
          tip: {
            reason: 'Clarified auth test.',
            draft: 'Fix token-expiry test.',
            task: 'Fix failing token-expiry test in src/auth/session.test.ts.'
          }
        }
      ])
    })
    runExporter({
      taskId: 'C5.4',
      dbPath: c54.snapPath,
      runtimeHomeDir: c54.runtimeHomeDir,
      candidateDir: c54.candidateDir
    })
    expect(verifyC54({ candidateDir: c54.candidateDir, dbPath: c54.snapPath }).pass).toBe(true)
  })
})
