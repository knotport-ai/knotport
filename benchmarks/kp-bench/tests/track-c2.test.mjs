// Track C2 registration plus red/green proofs for power policy, provider failover and liveness:
// C2.1 battery throttle and resume, C2.2 failover without duplicates, C2.3 kill-liveness recovery.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runVerifier as verifyC21 } from '../tasks/C2/C2.1-power-policy-battery-throttle-resume/verifier/verify.mjs'
import { runVerifier as verifyC22 } from '../tasks/C2/C2.2-provider-limit-failover-no-dup/verifier/verify.mjs'
import { runVerifier as verifyC23 } from '../tasks/C2/C2.3-worker-process-kill-liveness-recovery/verifier/verify.mjs'
import {
  assertValidWrittenVerdict,
  createC2Db,
  makeTempDir,
  removeTempDirs,
  writeJson
} from './track-c2-helpers.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')

afterEach(removeTempDirs)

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

})
