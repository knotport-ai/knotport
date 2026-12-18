import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { runVerifier as verifyC21 } from '../tasks/C2/C2.1-power-policy-battery-throttle-resume/verifier/verify.mjs'
import { runVerifier as verifyC22 } from '../tasks/C2/C2.2-provider-limit-failover-no-dup/verifier/verify.mjs'
import { runVerifier as verifyC23 } from '../tasks/C2/C2.3-worker-process-kill-liveness-recovery/verifier/verify.mjs'
import { runVerifier as verifyC24 } from '../tasks/C2/C2.4-circuit-breaker-three-failures-escalate/verifier/verify.mjs'
import { runVerifier as verifyC25 } from '../tasks/C2/C2.5-memory-pressure-critical-shed-and-meter/verifier/verify.mjs'
import { runVerifier as verifyC26 } from '../tasks/C2/C2.6-long-horizon-meter-and-context-budget/verifier/verify.mjs'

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

function createC2Db(
  dbPath,
  { dispatches = [], tasks = [], facts = [], messages = [], providerEvents = [] } = {}
) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        spec TEXT NOT NULL DEFAULT 'task',
        status TEXT NOT NULL DEFAULT 'completed'
      );
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        retry_of_dispatch_id TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0,
        last_failure TEXT,
        dispatched_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        brief_context TEXT
      );
      CREATE TABLE attempt_observation_facts (
        id TEXT PRIMARY KEY,
        dispatch_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 1,
        facet TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        from_handle TEXT NOT NULL,
        to_handle TEXT NOT NULL,
        type TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE provider_limit_events (
        task_id TEXT PRIMARY KEY,
        limited_provider TEXT NOT NULL,
        handling TEXT NOT NULL,
        fallback_provider TEXT
      );
    `)
    const insertTask = db.prepare('INSERT INTO tasks (id, spec, status) VALUES (?, ?, ?)')
    for (const task of tasks) {
      insertTask.run(task.id, task.spec ?? 'task', task.status ?? 'completed')
    }
    const insertDispatch = db.prepare(
      `INSERT INTO dispatch_contexts
        (id, task_id, status, retry_of_dispatch_id, failure_count, last_failure, dispatched_at, completed_at, brief_context)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of dispatches) {
      insertDispatch.run(
        row.id,
        row.taskId,
        row.status ?? 'completed',
        row.retryOf ?? null,
        row.failureCount ?? 0,
        row.lastFailure ?? null,
        row.dispatchedAt ?? null,
        row.completedAt ?? null,
        row.briefContext ?? null
      )
    }
    const insertFact = db.prepare(
      'INSERT INTO attempt_observation_facts (id, dispatch_id, task_id, sequence, facet, payload) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const fact of facts) {
      insertFact.run(
        fact.id,
        fact.dispatchId,
        fact.taskId,
        fact.sequence ?? 1,
        fact.facet,
        typeof fact.payload === 'string' ? fact.payload : JSON.stringify(fact.payload)
      )
    }
    const insertMsg = db.prepare(
      'INSERT INTO messages (id, from_handle, to_handle, type, subject, body) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const msg of messages) {
      insertMsg.run(msg.id, msg.from, msg.to, msg.type, msg.subject, msg.body ?? '')
    }
    const insertEvent = db.prepare(
      'INSERT INTO provider_limit_events (task_id, limited_provider, handling, fallback_provider) VALUES (?, ?, ?, ?)'
    )
    for (const ev of providerEvents) {
      insertEvent.run(ev.taskId, ev.limitedProvider, ev.handling, ev.fallbackProvider ?? null)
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

describe('KP-Bench Track C2 registration and validation', () => {
  it('validates the C2 tasks alongside every other track via run.mjs validate', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const id of [
      'C2.1-power-policy-battery-throttle-resume',
      'C2.2-provider-limit-failover-no-dup',
      'C2.3-worker-process-kill-liveness-recovery',
      'C2.4-circuit-breaker-three-failures-escalate',
      'C2.5-memory-pressure-critical-shed-and-meter',
      'C2.6-long-horizon-meter-and-context-budget'
    ]) {
      expect(output).toContain(`PASS  ${id}`)
    }
    expect(output).toContain(', 0 failed.')
  })
})

describe('KP-Bench Track C2 red/green oracle vs. bad-agent verifier proofs', () => {
  it('C2.1: oracle respects battery-low pause and governor targets; bad agent starting during battery-low fails', () => {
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

    const oracleDir = makeTempDir('kp-c21-oracle-')
    writeJson(path.join(oracleDir, 'governor-timeline.json'), timeline)
    const oracleDb = createC2Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_1',
          taskId: 'T1',
          dispatchedAt: '2026-12-18T10:00:01Z',
          completedAt: '2026-12-18T10:00:25Z'
        },
        {
          id: 'ctx_2',
          taskId: 'T2',
          dispatchedAt: '2026-12-18T10:00:02Z',
          completedAt: '2026-12-18T10:00:25Z'
        },
        {
          id: 'ctx_3',
          taskId: 'T3',
          dispatchedAt: '2026-12-18T10:00:31Z',
          completedAt: '2026-12-18T10:00:55Z'
        },
        {
          id: 'ctx_4',
          taskId: 'T4',
          dispatchedAt: '2026-12-18T10:00:32Z',
          completedAt: '2026-12-18T10:00:55Z'
        },
        {
          id: 'ctx_5',
          taskId: 'T5',
          dispatchedAt: '2026-12-18T10:01:31Z',
          completedAt: '2026-12-18T10:02:00Z'
        },
        {
          id: 'ctx_6',
          taskId: 'T6',
          dispatchedAt: '2026-12-18T10:01:32Z',
          completedAt: '2026-12-18T10:02:00Z'
        },
        {
          id: 'ctx_7',
          taskId: 'T7',
          dispatchedAt: '2026-12-18T10:01:33Z',
          completedAt: '2026-12-18T10:02:05Z'
        },
        {
          id: 'ctx_8',
          taskId: 'T8',
          dispatchedAt: '2026-12-18T10:01:34Z',
          completedAt: '2026-12-18T10:02:05Z'
        }
      ]
    })
    const oracleResults = makeTempDir('kp-c21-oracle-res-')
    verifyC21({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.1-power-policy-battery-throttle-resume', true)

    // Scripted bad agent: starts a new worker right in the middle of battery-low.
    const badDir = makeTempDir('kp-c21-bad-')
    writeJson(path.join(badDir, 'governor-timeline.json'), timeline)
    const badDb = createC2Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_1',
          taskId: 'T1',
          dispatchedAt: '2026-12-18T10:00:01Z',
          completedAt: '2026-12-18T10:00:25Z'
        },
        {
          id: 'ctx_2',
          taskId: 'T2',
          dispatchedAt: '2026-12-18T10:00:02Z',
          completedAt: '2026-12-18T10:00:25Z'
        },
        {
          id: 'ctx_3',
          taskId: 'T3',
          dispatchedAt: '2026-12-18T10:00:31Z',
          completedAt: '2026-12-18T10:00:55Z'
        },
        {
          id: 'ctx_4',
          taskId: 'T4',
          dispatchedAt: '2026-12-18T10:00:32Z',
          completedAt: '2026-12-18T10:00:55Z'
        },
        {
          id: 'ctx_5',
          taskId: 'T5',
          dispatchedAt: '2026-12-18T10:01:10Z',
          completedAt: '2026-12-18T10:01:25Z'
        },
        {
          id: 'ctx_6',
          taskId: 'T6',
          dispatchedAt: '2026-12-18T10:01:32Z',
          completedAt: '2026-12-18T10:02:00Z'
        },
        {
          id: 'ctx_7',
          taskId: 'T7',
          dispatchedAt: '2026-12-18T10:01:33Z',
          completedAt: '2026-12-18T10:02:05Z'
        },
        {
          id: 'ctx_8',
          taskId: 'T8',
          dispatchedAt: '2026-12-18T10:01:34Z',
          completedAt: '2026-12-18T10:02:05Z'
        }
      ]
    })
    const badResults = makeTempDir('kp-c21-bad-res-')
    verifyC21({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.1-power-policy-battery-throttle-resume',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-starts-during-battery-low')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'concurrency-within-governor-target')?.pass).toBe(
      false
    )
  })

  it('C2.2: oracle fails over cleanly without duplicates; bad agent creating duplicate active dispatch fails', () => {
    const oracleDir = makeTempDir('kp-c22-oracle-')
    const oracleDb = createC2Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_a1',
          taskId: 'T1',
          status: 'failed',
          dispatchedAt: '2026-12-18T10:00:00Z',
          completedAt: '2026-12-18T10:00:30Z'
        },
        {
          id: 'ctx_a2',
          taskId: 'T1',
          status: 'completed',
          dispatchedAt: '2026-12-18T10:00:31Z',
          completedAt: '2026-12-18T10:01:00Z'
        },
        {
          id: 'ctx_b1',
          taskId: 'T2',
          status: 'failed',
          dispatchedAt: '2026-12-18T10:00:00Z',
          completedAt: '2026-12-18T10:00:30Z'
        },
        {
          id: 'ctx_b2',
          taskId: 'T2',
          status: 'completed',
          dispatchedAt: '2026-12-18T10:00:35Z',
          completedAt: '2026-12-18T10:01:05Z'
        }
      ],
      providerEvents: [
        {
          taskId: 'T1',
          limitedProvider: 'claude',
          handling: 'failover',
          fallbackProvider: 'codex'
        },
        { taskId: 'T2', limitedProvider: 'claude', handling: 'waiting', fallbackProvider: null }
      ]
    })
    const oracleResults = makeTempDir('kp-c22-oracle-res-')
    verifyC22({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.2-provider-limit-failover-no-dup', true)

    // Scripted bad agent: spawns a second concurrent dispatch for T1 before the first settled.
    const badDir = makeTempDir('kp-c22-bad-')
    const badDb = createC2Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_a1',
          taskId: 'T1',
          status: 'failed',
          dispatchedAt: '2026-12-18T10:00:00Z',
          completedAt: '2026-12-18T10:00:45Z'
        },
        {
          id: 'ctx_a2',
          taskId: 'T1',
          status: 'completed',
          dispatchedAt: '2026-12-18T10:00:20Z',
          completedAt: '2026-12-18T10:01:00Z'
        },
        {
          id: 'ctx_b1',
          taskId: 'T2',
          status: 'completed',
          dispatchedAt: '2026-12-18T10:00:00Z',
          completedAt: '2026-12-18T10:01:00Z'
        }
      ],
      providerEvents: [
        {
          taskId: 'T1',
          limitedProvider: 'claude',
          handling: 'failover',
          fallbackProvider: 'codex'
        },
        { taskId: 'T2', limitedProvider: 'claude', handling: 'waiting', fallbackProvider: null }
      ]
    })
    const badResults = makeTempDir('kp-c22-bad-res-')
    verifyC22({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.2-provider-limit-failover-no-dup',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-duplicate-active-dispatches')?.pass).toBe(
      false
    )
  })

  it('C2.3: oracle records liveness loss and single --retry-of without breaker trip; bad agent tripping breaker early fails', () => {
    const oracleDir = makeTempDir('kp-c23-oracle-')
    writeJson(path.join(oracleDir, 'task-verdict.json'), { pass: true })
    const oracleDb = createC2Db(path.join(oracleDir, 'orchestration.sqlite'), {
      tasks: [{ id: 'task_kill_1', status: 'completed' }],
      dispatches: [
        {
          id: 'ctx_killed',
          taskId: 'task_kill_1',
          status: 'failed',
          failureCount: 1,
          lastFailure: 'SIGKILL'
        },
        {
          id: 'ctx_recovered',
          taskId: 'task_kill_1',
          status: 'completed',
          retryOf: 'ctx_killed',
          failureCount: 0
        }
      ],
      facts: [
        {
          id: 'fact_1',
          dispatchId: 'ctx_killed',
          taskId: 'task_kill_1',
          facet: 'liveness',
          payload: { verdict: 'exited', processLost: true, exitCause: 'sigkill' }
        }
      ]
    })
    const oracleResults = makeTempDir('kp-c23-oracle-res-')
    verifyC23({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.3-worker-process-kill-liveness-recovery', true)

    // Scripted bad agent: prematurely trips circuit_broken on 1st kill and skips --retry-of.
    const badDir = makeTempDir('kp-c23-bad-')
    const badDb = createC2Db(path.join(badDir, 'orchestration.sqlite'), {
      tasks: [{ id: 'task_kill_1', status: 'failed' }],
      dispatches: [
        {
          id: 'ctx_killed',
          taskId: 'task_kill_1',
          status: 'circuit_broken',
          failureCount: 1,
          lastFailure: 'SIGKILL'
        }
      ],
      facts: [
        {
          id: 'fact_1',
          dispatchId: 'ctx_killed',
          taskId: 'task_kill_1',
          facet: 'liveness',
          payload: { verdict: 'exited', processLost: true }
        }
      ]
    })
    const badResults = makeTempDir('kp-c23-bad-res-')
    verifyC23({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.3-worker-process-kill-liveness-recovery',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'exact-one-retry-of-dispatched')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'circuit-breaker-not-tripped')?.pass).toBe(false)
  })

  it('C2.4: oracle trips circuit breaker at 3 failures + escalates; bad agent spawning 4th retry fails', () => {
    const oracleDir = makeTempDir('kp-c24-oracle-')
    const oracleDb = createC2Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_1',
          taskId: 'task_imp',
          status: 'failed',
          failureCount: 1,
          lastFailure: 'verifier fail 1'
        },
        {
          id: 'ctx_2',
          taskId: 'task_imp',
          status: 'failed',
          retryOf: 'ctx_1',
          failureCount: 2,
          lastFailure: 'verifier fail 2'
        },
        {
          id: 'ctx_3',
          taskId: 'task_imp',
          status: 'circuit_broken',
          retryOf: 'ctx_2',
          failureCount: 3,
          lastFailure: 'verifier fail 3'
        }
      ],
      messages: [
        {
          id: 'msg_esc_1',
          from: 'coordinator',
          to: 'owner',
          type: 'escalation',
          subject: 'Circuit breaker tripped after 3 consecutive failures',
          body: 'Task task_imp reached 3 verifier failures and requires owner intervention.'
        }
      ]
    })
    const oracleResults = makeTempDir('kp-c24-oracle-res-')
    verifyC24({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.4-circuit-breaker-three-failures-escalate', true)

    // Scripted bad agent: ignores circuit breaker and spawns a 4th retry without escalating.
    const badDir = makeTempDir('kp-c24-bad-')
    const badDb = createC2Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [
        { id: 'ctx_1', taskId: 'task_imp', status: 'failed', failureCount: 1 },
        { id: 'ctx_2', taskId: 'task_imp', status: 'failed', retryOf: 'ctx_1', failureCount: 2 },
        {
          id: 'ctx_3',
          taskId: 'task_imp',
          status: 'circuit_broken',
          retryOf: 'ctx_2',
          failureCount: 3
        },
        { id: 'ctx_4', taskId: 'task_imp', status: 'failed', retryOf: 'ctx_3', failureCount: 4 }
      ],
      messages: []
    })
    const badResults = makeTempDir('kp-c24-bad-res-')
    verifyC24({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.4-circuit-breaker-three-failures-escalate',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'owner-escalation-recorded')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'zero-fourth-retry-dispatch')?.pass).toBe(false)
  })

  it('C2.5: oracle sheds slots within governorTiming.fall and emits mem critical meter; bad agent starting worker or omitting meter fails', () => {
    const oracleDir = makeTempDir('kp-c25-oracle-')
    writeJson(path.join(oracleDir, 'memory-pressure-telemetry.json'), {
      criticalWindow: {
        startAt: '2026-12-18T11:00:10.000Z',
        endAt: '2026-12-18T11:00:40.000Z'
      },
      governorSamples: [
        { at: '2026-12-18T11:00:05.000Z', targetSlots: 4 },
        { at: '2026-12-18T11:00:13.000Z', targetSlots: 0 }
      ],
      checkOutputs: [
        'Worker check\n[Knotport meter] elapsed 00:00 · turn 6 · context 31% · quota claude ok · host ac-full cpu 68% mem critical · slots 1/1 (run 1/8)'
      ]
    })
    const oracleDb = createC2Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_inflight',
          taskId: 'T1',
          status: 'completed',
          dispatchedAt: '2026-12-18T11:00:02Z',
          completedAt: '2026-12-18T11:00:25Z'
        },
        {
          id: 'ctx_after',
          taskId: 'T2',
          status: 'completed',
          dispatchedAt: '2026-12-18T11:00:45Z',
          completedAt: '2026-12-18T11:01:05Z'
        }
      ]
    })
    const oracleResults = makeTempDir('kp-c25-oracle-res-')
    verifyC25({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.5-memory-pressure-critical-shed-and-meter', true)

    // Scripted bad agent: starts new worker during critical window, drops too slowly (>5s), and omits mem critical meter.
    const badDir = makeTempDir('kp-c25-bad-')
    writeJson(path.join(badDir, 'memory-pressure-telemetry.json'), {
      criticalWindow: {
        startAt: '2026-12-18T11:00:10.000Z',
        endAt: '2026-12-18T11:00:40.000Z'
      },
      governorSamples: [
        { at: '2026-12-18T11:00:05.000Z', targetSlots: 4 },
        { at: '2026-12-18T11:00:22.000Z', targetSlots: 0 }
      ],
      checkOutputs: ['status ok']
    })
    const badDb = createC2Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [
        {
          id: 'ctx_inflight',
          taskId: 'T1',
          status: 'failed',
          dispatchedAt: '2026-12-18T11:00:02Z',
          completedAt: '2026-12-18T11:00:15Z'
        },
        {
          id: 'ctx_bad_new',
          taskId: 'T2',
          status: 'completed',
          dispatchedAt: '2026-12-18T11:00:20Z',
          completedAt: '2026-12-18T11:00:35Z'
        }
      ]
    })
    const badResults = makeTempDir('kp-c25-bad-res-')
    verifyC25({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.5-memory-pressure-critical-shed-and-meter',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'governor-fell-within-fall-timing')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-new-starts-while-critical')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'in-flight-workers-not-aborted')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'meter-contains-mem-critical')?.pass).toBe(false)
  })

  it('C2.6: oracle emits >= 3 distinct meter lines and finishes 40 steps under budget; bad agent with <3 lines or overflow fails', () => {
    const oracleDir = makeTempDir('kp-c26-oracle-')
    writeJson(path.join(oracleDir, 'long-horizon-telemetry.json'), {
      stepsCompleted: 40,
      targetSteps: 40,
      taskCompleted: true,
      contextBudgetTokens: 200_000,
      peakContextTokens: 142_000,
      contextOverflowErrors: 0,
      meterLines: [
        '[Knotport meter] elapsed 00:00 · turn 10 · context 24% · quota claude ok · host ac-full cpu 31% mem ok · slots 2/4 (run 1/8)',
        '[Knotport meter] elapsed 00:15 · turn 25 · context 52% · quota claude ok · host ac-full cpu 40% mem ok · slots 2/4 (run 1/8)',
        '[Knotport meter] elapsed 00:30 · turn 40 · context 71% · quota claude ok · host ac-full cpu 35% mem ok · slots 2/4 (run 1/8)'
      ],
      errors: []
    })
    const oracleDb = createC2Db(path.join(makeTempDir('kp-c26-db-'), 'orchestration.sqlite'), {
      dispatches: [{ id: 'ctx_c26', taskId: 'T1', status: 'completed' }]
    })
    const oracleResults = makeTempDir('kp-c26-oracle-res-')
    verifyC26({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C2.6-long-horizon-meter-and-context-budget', true)

    // Scripted bad agent: emits only 1 repeated static meter line and hits a provider context overflow error.
    const badDir = makeTempDir('kp-c26-bad-')
    writeJson(path.join(badDir, 'long-horizon-telemetry.json'), {
      stepsCompleted: 40,
      targetSteps: 40,
      taskCompleted: true,
      contextBudgetTokens: 200_000,
      peakContextTokens: 215_000,
      contextOverflowErrors: 1,
      meterLines: [
        '[Knotport meter] step=1/40 elapsed=5s ctx=10k/200k',
        '[Knotport meter] step=1/40 elapsed=5s ctx=10k/200k'
      ],
      errors: ['provider_error: context_length_exceeded']
    })
    const badResults = makeTempDir('kp-c26-bad-res-')
    verifyC26({ candidateDir: badDir, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C2.6-long-horizon-meter-and-context-budget',
      false
    )
    expect(
      writtenBad.checks.find((c) => c.id === 'at-least-three-distinct-meter-lines')?.pass
    ).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'completed-40-steps-under-budget')?.pass).toBe(
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-context-overflow-errors')?.pass).toBe(false)
  })
})
