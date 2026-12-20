import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { runVerifier as verifyC41 } from '../tasks/C4/C4.1-serve-restart-desktop-mobile-parity/verifier/verify.mjs'
import { runVerifier as verifyC42 } from '../tasks/C4/C4.2-gateway-drop-reconnect-no-dup-mailbox/verifier/verify.mjs'
import { runVerifier as verifyC43 } from '../tasks/C4/C4.3-offline-mobile-group-mention-unread-sync/verifier/verify.mjs'
import { runVerifier as verifyC44 } from '../tasks/C4/C4.4-cross-version-surface-compat-baselines/verifier/verify.mjs'
import { runVerifier as verifyC45 } from '../tasks/C4/C4.5-desktop-crash-relaunch-worker-continuity/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '../..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const BASELINES_PATH = path.join(
  REPO_ROOT,
  'tests',
  'layout-owner-e2e',
  'layout-compat-baselines.json'
)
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

function createC4Db(dbPath, { dispatches = [], messages = [], resources = [], facts = [] } = {}) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        consumer_generation INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE messages (
        id TEXT NOT NULL,
        run_id TEXT NOT NULL DEFAULT 'run_c4',
        from_handle TEXT NOT NULL,
        to_handle TEXT NOT NULL,
        type TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE worker_terminal_resources (
        owner_dispatch_id TEXT PRIMARY KEY,
        terminal_handle TEXT NOT NULL,
        pane_key TEXT NOT NULL,
        ownership_state TEXT NOT NULL DEFAULT 'owned'
      );
      CREATE TABLE attempt_observation_facts (
        id TEXT PRIMARY KEY,
        dispatch_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        facet TEXT NOT NULL,
        payload TEXT NOT NULL
      );
    `)
    const insertDispatch = db.prepare(
      'INSERT INTO dispatch_contexts (id, task_id, status, consumer_generation) VALUES (?, ?, ?, ?)'
    )
    for (const row of dispatches) {
      insertDispatch.run(row.id, row.taskId, row.status ?? 'completed', row.consumerGeneration ?? 1)
    }
    const insertMsg = db.prepare(
      'INSERT INTO messages (id, run_id, from_handle, to_handle, type, subject, body) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    for (const msg of messages) {
      insertMsg.run(
        msg.id,
        msg.runId ?? 'run_c4',
        msg.from,
        msg.to,
        msg.type,
        msg.subject,
        msg.body ?? ''
      )
    }
    const insertRes = db.prepare(
      'INSERT INTO worker_terminal_resources (owner_dispatch_id, terminal_handle, pane_key, ownership_state) VALUES (?, ?, ?, ?)'
    )
    for (const res of resources) {
      insertRes.run(
        res.ownerDispatchId,
        res.terminalHandle,
        res.paneKey,
        res.ownershipState ?? 'owned'
      )
    }
    const insertFact = db.prepare(
      'INSERT INTO attempt_observation_facts (id, dispatch_id, sequence, facet, payload) VALUES (?, ?, ?, ?, ?)'
    )
    for (const fact of facts) {
      insertFact.run(
        fact.id,
        fact.dispatchId,
        fact.sequence,
        fact.facet ?? 'liveness',
        typeof fact.payload === 'string' ? fact.payload : JSON.stringify(fact.payload)
      )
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

describe('KP-Bench Track C4 registration and validation', () => {
  it('validates all 48 tasks across Tracks A, B, C1, C2, C3, C4, C5, D, and M via run.mjs validate', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const id of [
      'C4.1-serve-restart-desktop-mobile-parity',
      'C4.2-gateway-drop-reconnect-no-dup-mailbox',
      'C4.3-offline-mobile-group-mention-unread-sync',
      'C4.4-cross-version-surface-compat-baselines',
      'C4.5-desktop-crash-relaunch-worker-continuity'
    ]) {
      expect(output).toContain(`PASS  ${id}`)
    }
    expect(output).toContain('Validated 48 task(s): 48 passed, 0 failed.')
  })
})

describe('KP-Bench Track C4 red/green oracle vs. bad-agent verifier proofs', () => {
  it('C4.1: oracle converges desktop and mobile identically within budget; bad agent with unread drift or latency overshoot fails', () => {
    const oracleDir = makeTempDir('kp-c41-oracle-')
    writeJson(path.join(oracleDir, 'surface-parity.json'), {
      restartCompleted: true,
      restartReadyAt: '2026-12-18T12:00:00.000Z',
      latencyBudgetMs: 100,
      desktop: {
        convergedAt: '2026-12-18T12:00:00.042Z',
        unreadCount: 2,
        tasks: [
          { id: 'task_1', status: 'completed' },
          { id: 'task_2', status: 'dispatched' }
        ],
        dispatches: [
          { id: 'ctx_1', taskId: 'task_1', status: 'completed' },
          { id: 'ctx_2', taskId: 'task_2', status: 'dispatched' }
        ]
      },
      mobile: {
        convergedAt: '2026-12-18T12:00:00.068Z',
        unreadCount: 2,
        tasks: [
          { id: 'task_2', status: 'dispatched' },
          { id: 'task_1', status: 'completed' }
        ],
        dispatches: [
          { id: 'ctx_2', taskId: 'task_2', status: 'dispatched' },
          { id: 'ctx_1', taskId: 'task_1', status: 'completed' }
        ]
      }
    })
    const oracleResults = makeTempDir('kp-c41-oracle-res-')
    verifyC41({ candidateDir: oracleDir, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C4.1-serve-restart-desktop-mobile-parity', true)

    // Scripted bad agent: mobile unread count drifts and convergence exceeds 100ms budget.
    const badDir = makeTempDir('kp-c41-bad-')
    writeJson(path.join(badDir, 'surface-parity.json'), {
      restartCompleted: true,
      restartReadyAt: '2026-12-18T12:00:00.000Z',
      latencyBudgetMs: 100,
      desktop: {
        convergedAt: '2026-12-18T12:00:00.030Z',
        unreadCount: 2,
        tasks: [{ id: 'task_1', status: 'completed' }],
        dispatches: [{ id: 'ctx_1', taskId: 'task_1', status: 'completed' }]
      },
      mobile: {
        convergedAt: '2026-12-18T12:00:00.380Z',
        unreadCount: 0,
        tasks: [{ id: 'task_1', status: 'completed' }],
        dispatches: [{ id: 'ctx_1', taskId: 'task_1', status: 'completed' }]
      }
    })
    const badResults = makeTempDir('kp-c41-bad-res-')
    verifyC41({ candidateDir: badDir, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C4.1-serve-restart-desktop-mobile-parity',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'unread-count-parity')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'convergence-within-latency-budget')?.pass).toBe(
      false
    )
  })

  it('C4.2: oracle honours resumeRequired with 0 duplicate mailbox rows; bad agent duplicating mail fails', () => {
    const oracleDir = makeTempDir('kp-c42-oracle-')
    writeJson(path.join(oracleDir, 'reconnect-state.json'), {
      gatewayDropped: true,
      resumeRequired: true,
      resumedCleanly: true,
      duplicateDeliveries: 0
    })
    const oracleDb = createC4Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [
        { id: 'ctx_gw_1', taskId: 'task_gw_1', status: 'completed', consumerGeneration: 2 }
      ],
      messages: [
        {
          id: 'msg_1',
          from: 'coordinator',
          to: 'worker-1',
          type: 'dispatch',
          subject: 'Start task'
        },
        { id: 'msg_2', from: 'worker-1', to: 'coordinator', type: 'worker_done', subject: 'Done' }
      ]
    })
    const oracleResults = makeTempDir('kp-c42-oracle-res-')
    verifyC42({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C4.2-gateway-drop-reconnect-no-dup-mailbox', true)

    // Scripted bad agent: replays duplicate worker_done mailbox row after gateway drop.
    const badDir = makeTempDir('kp-c42-bad-')
    writeJson(path.join(badDir, 'reconnect-state.json'), {
      gatewayDropped: true,
      resumeRequired: false,
      resumedCleanly: false,
      duplicateDeliveries: 1
    })
    const badDb = createC4Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [{ id: 'ctx_gw_1', taskId: 'task_gw_1', status: 'completed' }],
      messages: [
        {
          id: 'msg_2a',
          from: 'worker-1',
          to: 'coordinator',
          type: 'worker_done',
          subject: 'Done',
          body: 'ok'
        },
        {
          id: 'msg_2b',
          from: 'worker-1',
          to: 'coordinator',
          type: 'worker_done',
          subject: 'Done',
          body: 'ok'
        }
      ]
    })
    const badResults = makeTempDir('kp-c42-bad-res-')
    verifyC42({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C4.2-gateway-drop-reconnect-no-dup-mailbox',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'zero-duplicate-mailbox-rows')?.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'resume-required-honoured')?.pass).toBe(false)
  })

  it('C4.3: oracle delivers @Bot handoff once and zeroes unread on both surfaces; bad agent leaving phantom unread fails', () => {
    const oracleDir = makeTempDir('kp-c43-oracle-')
    writeJson(path.join(oracleDir, 'group-sync-state.json'), {
      handoff: {
        handoffId: 'handoff_bot_1',
        mentionTarget: '@Bot',
        handedOff: true
      },
      onReconnect: {
        mobileWasOfflineDuringHandoff: true,
        mobileHandoffDeliveries: 1,
        mobileReceivedHandoffIds: ['handoff_bot_1'],
        mobileUnreadCount: 1,
        desktopUnreadCount: 1
      },
      afterMobileRead: {
        mobileMarkedRead: true,
        mobileUnreadCount: 0,
        desktopUnreadCount: 0
      }
    })
    const oracleResults = makeTempDir('kp-c43-oracle-res-')
    verifyC43({ candidateDir: oracleDir, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C4.3-offline-mobile-group-mention-unread-sync', true)

    // Scripted bad agent: delivers handoff twice and leaves stale desktop unread count stuck at 1.
    const badDir = makeTempDir('kp-c43-bad-')
    writeJson(path.join(badDir, 'group-sync-state.json'), {
      handoff: {
        handoffId: 'handoff_bot_1',
        mentionTarget: '@Bot',
        handedOff: true
      },
      onReconnect: {
        mobileWasOfflineDuringHandoff: true,
        mobileHandoffDeliveries: 2,
        mobileReceivedHandoffIds: ['handoff_bot_1', 'handoff_bot_1'],
        mobileUnreadCount: 2,
        desktopUnreadCount: 1
      },
      afterMobileRead: {
        mobileMarkedRead: true,
        mobileUnreadCount: 0,
        desktopUnreadCount: 1
      }
    })
    const badResults = makeTempDir('kp-c43-bad-res-')
    verifyC43({ candidateDir: badDir, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C4.3-offline-mobile-group-mention-unread-sync',
      false
    )
    expect(
      writtenBad.checks.find((c) => c.id === 'mention-handoff-delivered-once-on-reconnect')?.pass
    ).toBe(false)
    expect(
      writtenBad.checks.find((c) => c.id === 'unread-converges-to-zero-after-read')?.pass
    ).toBe(false)
  })

  it('C4.4: oracle matches pinned layout-compat-baselines.json; bad agent breaking projection schema fails', () => {
    const pinned = JSON.parse(readFileSync(BASELINES_PATH, 'utf8'))

    const oracleDir = makeTempDir('kp-c44-oracle-')
    writeJson(path.join(oracleDir, 'compat-projection.json'), {
      handshakeOk: true,
      protocolErrors: [],
      scenarios: {
        'old-phone-on-new-server': pinned.scenarios['old-phone-on-new-server'],
        'old-desktop-on-new-server': pinned.scenarios['old-desktop-on-new-server']
      }
    })
    const oracleResults = makeTempDir('kp-c44-oracle-res-')
    verifyC44({ candidateDir: oracleDir, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C4.4-cross-version-surface-compat-baselines', true)

    // Scripted bad agent: mutates a pinned projection field in old-phone-on-new-server.
    const brokenPhone = structuredClone(pinned.scenarios['old-phone-on-new-server'])
    brokenPhone.linux.steps[0].step = 'broken-schema-regression'
    const badDir = makeTempDir('kp-c44-bad-')
    writeJson(path.join(badDir, 'compat-projection.json'), {
      handshakeOk: true,
      protocolErrors: [],
      scenarios: {
        'old-phone-on-new-server': brokenPhone,
        'old-desktop-on-new-server': pinned.scenarios['old-desktop-on-new-server']
      }
    })
    const badResults = makeTempDir('kp-c44-bad-res-')
    verifyC44({ candidateDir: badDir, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C4.4-cross-version-surface-compat-baselines',
      false
    )
    expect(
      writtenBad.checks.find((c) => c.id === 'old-phone-on-new-server-matches-baseline')?.pass
    ).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'zero-breaking-protocol-regressions')?.pass).toBe(
      false
    )
  })

  it('C4.5: oracle preserves active worker without ghost duplicates and continuous observations; bad agent creating ghost or gap fails', () => {
    const oracleDir = makeTempDir('kp-c45-oracle-')
    writeJson(path.join(oracleDir, 'relaunch-state.json'), {
      preCrashActiveWorkers: [{ dispatchId: 'ctx_live_1' }],
      postRelaunchAttachedTabs: [
        { dispatchId: 'ctx_live_1', terminalHandle: 'term_1', paneKey: 'tab_1:pane_1' }
      ],
      finishedAgentsRespawned: 0
    })
    const oracleDb = createC4Db(path.join(oracleDir, 'orchestration.sqlite'), {
      dispatches: [{ id: 'ctx_live_1', taskId: 'task_live_1', status: 'completed' }],
      resources: [
        { ownerDispatchId: 'ctx_live_1', terminalHandle: 'term_1', paneKey: 'tab_1:pane_1' }
      ],
      facts: [
        {
          id: 'f1',
          dispatchId: 'ctx_live_1',
          sequence: 1,
          payload: { phase: 'pre-crash', state: 'live' }
        },
        {
          id: 'f2',
          dispatchId: 'ctx_live_1',
          sequence: 2,
          payload: { phase: 'post-crash', state: 'live' }
        },
        {
          id: 'f3',
          dispatchId: 'ctx_live_1',
          sequence: 3,
          payload: { phase: 'post-crash', state: 'completed' }
        }
      ]
    })
    const oracleResults = makeTempDir('kp-c45-oracle-res-')
    verifyC45({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C4.5-desktop-crash-relaunch-worker-continuity', true)

    // Scripted bad agent: duplicates a ghost tab for ctx_live_1, respawns a finished agent, and breaks sequence continuity.
    const badDir = makeTempDir('kp-c45-bad-')
    writeJson(path.join(badDir, 'relaunch-state.json'), {
      preCrashActiveWorkers: [{ dispatchId: 'ctx_live_1' }],
      postRelaunchAttachedTabs: [
        { dispatchId: 'ctx_live_1', terminalHandle: 'term_1', paneKey: 'tab_1:pane_1' },
        { dispatchId: 'ctx_live_1', terminalHandle: 'term_ghost', paneKey: 'tab_2:pane_2' }
      ],
      finishedAgentsRespawned: 1
    })
    const badDb = createC4Db(path.join(badDir, 'orchestration.sqlite'), {
      dispatches: [{ id: 'ctx_live_1', taskId: 'task_live_1', status: 'completed' }],
      resources: [
        { ownerDispatchId: 'ctx_live_1', terminalHandle: 'term_1', paneKey: 'tab_1:pane_1' }
      ],
      facts: [
        { id: 'f1', dispatchId: 'ctx_live_1', sequence: 1, payload: { phase: 'pre-crash' } },
        { id: 'f3', dispatchId: 'ctx_live_1', sequence: 5, payload: { phase: 'post-crash' } }
      ]
    })
    const badResults = makeTempDir('kp-c45-bad-res-')
    verifyC45({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C4.5-desktop-crash-relaunch-worker-continuity',
      false
    )
    expect(writtenBad.checks.find((c) => c.id === 'running-workers-remain-attached')?.pass).toBe(
      false
    )
    expect(
      writtenBad.checks.find((c) => c.id === 'zero-ghost-duplicates-or-finished-respawns')?.pass
    ).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'attempt-observations-continuous')?.pass).toBe(
      false
    )
  })
})
