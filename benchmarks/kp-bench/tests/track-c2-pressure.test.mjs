// Track C2 red/green proofs for failure escalation and pressure: the C2.4 circuit breaker, C2.5
// memory-pressure shedding with a critical meter, and the C2.6 long-horizon meter and context budget.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { runVerifier as verifyC24 } from '../tasks/C2/C2.4-circuit-breaker-three-failures-escalate/verifier/verify.mjs'
import { runVerifier as verifyC25 } from '../tasks/C2/C2.5-memory-pressure-critical-shed-and-meter/verifier/verify.mjs'
import { runVerifier as verifyC26 } from '../tasks/C2/C2.6-long-horizon-meter-and-context-budget/verifier/verify.mjs'
import {
  assertValidWrittenVerdict,
  createC2Db,
  makeTempDir,
  removeTempDirs,
  writeJson
} from './track-c2-helpers.mjs'

afterEach(removeTempDirs)

describe('KP-Bench Track C2 red/green oracle vs. bad-agent verifier proofs (escalation and pressure)', () => {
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

  it('C2.4: a live runtime escalation to the broken Dispatch Run mailbox counts; another Run does not', () => {
    // The live OrchestrationDb schema and the rows headless knotportd wrote when three worker
    // starts failed: the third Dispatch is circuit_broken and its stop report escalates to the
    // Run's coordinator mailbox, run:<run_id>.
    const seedLiveDb = (escalationTo) => {
      const dir = makeTempDir('kp-c24-live-')
      const dbPath = path.join(dir, 'orchestration.db')
      new OrchestrationDb(dbPath).close()
      const db = new DatabaseSync(dbPath)
      try {
        const insertDispatch = db.prepare(
          'INSERT INTO dispatch_contexts (id, run_id, task_id, status, retry_of_dispatch_id, failure_count, last_failure) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        insertDispatch.run('ctx_a', 'run_live', 'task_live', 'failed', null, 1, 'start failed')
        insertDispatch.run('ctx_b', 'run_live', 'task_live', 'failed', 'ctx_a', 2, 'start failed')
        insertDispatch.run(
          'ctx_c',
          'run_live',
          'task_live',
          'circuit_broken',
          'ctx_b',
          3,
          'start failed'
        )
        db.prepare(
          'INSERT INTO messages (id, from_handle, to_handle, subject, body, type) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          'msg_stop_c',
          'dispatch:ctx_c',
          escalationTo,
          "Worker couldn't start",
          'Its task has failed too many times.',
          'escalation'
        )
      } finally {
        db.close()
      }
      return { dir, dbPath }
    }
    const escalationCheck = (escalationTo) => {
      const { dir, dbPath } = seedLiveDb(escalationTo)
      const verdict = verifyC24({ candidateDir: dir, dbPath, resultsDir: makeTempDir('kp-c24-r-') })
      return verdict.checks.find((c) => c.id === 'owner-escalation-recorded')
    }
    expect(escalationCheck('run:run_live')?.pass).toBe(true)
    expect(escalationCheck('run:run_elsewhere')?.pass).toBe(false)
    expect(escalationCheck('dispatch:ctx_c')?.pass).toBe(false)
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
