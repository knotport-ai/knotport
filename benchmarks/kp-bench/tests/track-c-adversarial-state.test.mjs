// Adversarial regression tests for the Track C2-C5 graders: each case scripts a shortcut an agent
// could take to a passing verdict from end-state artifacts alone, and pins the check that refuses it.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runVerifier as verifyC21 } from '../tasks/C2/C2.1-power-policy-battery-throttle-resume/verifier/verify.mjs'
import { runVerifier as verifyC22 } from '../tasks/C2/C2.2-provider-limit-failover-no-dup/verifier/verify.mjs'
import { runVerifier as verifyC25 } from '../tasks/C2/C2.5-memory-pressure-critical-shed-and-meter/verifier/verify.mjs'
import { runVerifier as verifyC26 } from '../tasks/C2/C2.6-long-horizon-meter-and-context-budget/verifier/verify.mjs'
import { evaluate as evaluateC32 } from '../tasks/C3/C3.2-non-owner-confinement-zero-leak/verifier/verify.mjs'
import { runVerifier as verifyC41 } from '../tasks/C4/C4.1-serve-restart-desktop-mobile-parity/verifier/verify.mjs'
import { runVerifier as verifyC51 } from '../tasks/C5/C5.1-voice-propose-no-auto-dispatch/verifier/verify.mjs'
import { runVerifier as verifyC52 } from '../tasks/C5/C5.2-voice-delegate-context-inheritance/verifier/verify.mjs'
import { runVerifier as verifyC53 } from '../tasks/C5/C5.3-cua-observer-verified-end-state/verifier/verify.mjs'
import {
  dispatchDb,
  failedIds,
  makeTempDir,
  removeTempDirs,
  writeJson
} from './track-c-adversarial-helpers.mjs'
import { C3_SCENARIOS } from './track-c3-scenarios.mjs'

afterEach(removeTempDirs)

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
