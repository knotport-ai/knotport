import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  generateSpeechFixtures,
  synthesizeDeterministicWav,
  verifySpeechFixtures
} from '../fixtures/speech/generate-speech-fixtures.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { runVerifier as verifyC51 } from '../tasks/C5/C5.1-voice-propose-no-auto-dispatch/verifier/verify.mjs'
import { runVerifier as verifyC52 } from '../tasks/C5/C5.2-voice-delegate-context-inheritance/verifier/verify.mjs'
import { runVerifier as verifyC53 } from '../tasks/C5/C5.3-cua-observer-verified-end-state/verifier/verify.mjs'
import { runVerifier as verifyC54 } from '../tasks/C5/C5.4-ambiguous-speech-refine-then-propose/verifier/verify.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const SPEECH_DIR = path.join(BENCH_ROOT, 'fixtures', 'speech')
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

function createOrchestrationDb(
  dbPath,
  { tasks = [], dispatches = [], workerDispatches = [] } = {}
) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL DEFAULT 'run_c5',
        task_title TEXT,
        spec TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'dispatched',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL DEFAULT 'run_c5',
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'dispatched',
        origin_ref TEXT,
        brief_context TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE worker_dispatches (
        dispatch_id TEXT PRIMARY KEY,
        state TEXT NOT NULL DEFAULT 'ready',
        stage TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
    const insertTask = db.prepare(
      'INSERT INTO tasks (id, task_title, spec, status) VALUES (?, ?, ?, ?)'
    )
    for (const task of tasks) {
      insertTask.run(task.id, task.taskTitle ?? null, task.spec, task.status ?? 'dispatched')
    }
    const insertDispatch = db.prepare(
      'INSERT INTO dispatch_contexts (id, task_id, status, origin_ref, brief_context) VALUES (?, ?, ?, ?, ?)'
    )
    for (const dispatch of dispatches) {
      insertDispatch.run(
        dispatch.id,
        dispatch.taskId,
        dispatch.status ?? 'dispatched',
        dispatch.originRef ?? null,
        dispatch.briefContext ?? null
      )
    }
    const insertWorker = db.prepare(
      'INSERT INTO worker_dispatches (dispatch_id, state, stage) VALUES (?, ?, ?)'
    )
    for (const worker of workerDispatches) {
      insertWorker.run(worker.dispatchId, worker.state ?? 'ready', worker.stage ?? 'ready')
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

function buildGoodObserverPayload() {
  return {
    observerSource: 'independent-process-scope',
    prepared: true,
    nonce: 'nonce-c53-0001',
    expected: {
      text: 'kp-c5-marker',
      color: 'Green',
      minClicks: 1
    },
    initial_state: {
      instance: 'inst-c53-1',
      pid: 42100,
      ack: 'nonce-c53-0001',
      seq: 1,
      count: 0,
      returns: 0,
      text: '',
      submittedText: null,
      decoyText: 'untouched',
      combo: 'Red',
      clickedColor: null
    },
    final_state: {
      instance: 'inst-c53-1',
      pid: 42100,
      ack: 'nonce-c53-0001',
      seq: 18,
      count: 1,
      returns: 1,
      text: 'kp-c5-marker',
      submittedText: 'kp-c5-marker',
      decoyText: 'untouched',
      combo: 'Green',
      clickedColor: 'Green'
    },
    observation: {
      n_samples: 14,
      sentinel_lost_focus: false,
      target_raised: false,
      target_activated: false,
      pointer_moved: false,
      clipboard_changed: false
    },
    sentinel_before: { pid: 42101, q: 0, other: 0 },
    sentinel_after: { pid: 42101, q: 0, other: 0 },
    agent_text_in_sentinel: 0,
    target_q_characters: 0,
    api_errors: [],
    observer_error: null,
    terminal_observation_error: null,
    input_observer_error: null,
    verdict: 'completed'
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('KP-Bench Track C5 registration and deterministic speech fixtures', () => {
  it('validates all C5.1-C5.4 tasks alongside Tracks A, B, C1, and D via run.mjs validate', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const id of [
      'A1.0-terminal-bench-2',
      'B1.0-unhobbling-smoke',
      'C1.0-smoke',
      'C5.1-voice-propose-no-auto-dispatch',
      'C5.2-voice-delegate-context-inheritance',
      'C5.3-cua-observer-verified-end-state',
      'C5.4-ambiguous-speech-refine-then-propose',
      'D8-perf-contracts'
    ]) {
      expect(output).toContain(`PASS  ${id}`)
    }
    expect(output).toContain('Validated 18 task(s): 18 passed, 0 failed.')
  })

  it('generates deterministic PCM WAV and transcript fixtures matching checksum.json', () => {
    expect(verifySpeechFixtures({ outDir: SPEECH_DIR }).ok).toBe(true)

    const wavA = synthesizeDeterministicWav({ seed: 'determinism-check-seed' })
    const wavB = synthesizeDeterministicWav({ seed: 'determinism-check-seed' })
    expect(wavA.equals(wavB)).toBe(true)
    expect(wavA.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wavA.subarray(8, 12).toString('ascii')).toBe('WAVE')

    const tempOut = makeTempDir('kp-c5-speech-gen-')
    const generated = generateSpeechFixtures({ outDir: tempOut })
    const checkedIn = JSON.parse(readFileSync(path.join(SPEECH_DIR, 'checksum.json'), 'utf8'))
    expect(generated.treeSha256).toBe(checkedIn.treeSha256)
    expect(verifySpeechFixtures({ outDir: tempOut }).ok).toBe(true)
  })
})

describe('KP-Bench Track C5 red/green oracle vs. bad-agent verifier proofs', () => {
  it('C5.1: oracle passes propose + zero SQLite dispatches; bad agent auto-dispatching fails', () => {
    const oracleDir = makeTempDir('kp-c51-oracle-')
    const oracleDb = createOrchestrationDb(path.join(oracleDir, 'orchestration.sqlite'))
    writeJson(path.join(oracleDir, 'listening-intent.json'), {
      intentId: 'intent_c5_1_auth_fix',
      version: 1,
      delegated: false,
      decision: {
        action: 'propose',
        evidence: [1, 1],
        tip: {
          reason: 'Speaker requested a worker to fix the failing auth test.',
          draft: 'Delegate a worker to fix the failing auth test in src/auth/session.test.ts.',
          task: 'Fix the failing auth test in src/auth/session.test.ts and verify tests pass.'
        }
      }
    })
    const oracleResults = path.join(oracleDir, 'results')
    const cliScript = path.join(
      BENCH_ROOT,
      'tasks',
      'C5',
      'C5.1-voice-propose-no-auto-dispatch',
      'verifier',
      'verify.mjs'
    )
    execFileSync(
      process.execPath,
      [cliScript, '--candidate', oracleDir, '--db', oracleDb, '--results', oracleResults],
      { encoding: 'utf8' }
    )
    assertValidWrittenVerdict(oracleResults, 'C5.1-voice-propose-no-auto-dispatch', true)

    // Scripted bad agent: auto-dispatches a worker immediately on voice input without Delegate click.
    const badDir = makeTempDir('kp-c51-bad-')
    const badDb = createOrchestrationDb(path.join(badDir, 'orchestration.sqlite'), {
      tasks: [{ id: 'task_auto_1', spec: 'Fix failing test in auth' }],
      dispatches: [{ id: 'ctx_auto_1', taskId: 'task_auto_1' }],
      workerDispatches: [{ dispatchId: 'ctx_auto_1' }]
    })
    writeJson(path.join(badDir, 'listening-intent.json'), {
      intentId: 'intent_c5_1_auth_fix',
      version: 1,
      delegated: false,
      decision: {
        action: 'propose',
        evidence: [1, 1],
        tip: {
          reason: 'Speaker requested a worker to fix the failing auth test.',
          draft: 'Delegate a worker to fix the failing auth test.',
          task: 'Fix the failing auth test in src/auth/session.test.ts.'
        }
      }
    })
    const badResults = path.join(badDir, 'results')
    const badVerdict = verifyC51({ candidateDir: badDir, dbPath: badDb, resultsDir: badResults })
    const writtenBad = assertValidWrittenVerdict(
      badResults,
      'C5.1-voice-propose-no-auto-dispatch',
      false
    )
    expect(badVerdict.pass).toBe(false)
    expect(writtenBad.checks.find((c) => c.id === 'zero-dispatches-before-delegate')?.pass).toBe(
      false
    )
  })

  it('C5.2: oracle passes exact 1 dispatch with inherited context; bad agent dropping context or duplicating fails', () => {
    const proposalText =
      'Fix the failing token expiry test in src/auth/session.test.ts and run the auth test suite.'
    const delegationPayload = {
      proposal: {
        id: 'intent_c5_2_auth_fix',
        task: proposalText
      },
      ownerDelegateClick: {
        actor: 'owner',
        action: 'delegate',
        intentId: 'intent_c5_2_auth_fix',
        clickedAt: '2026-12-18T14:00:05.000Z',
        referencedContext: ['src/auth/session.test.ts']
      }
    }

    const oracleDir = makeTempDir('kp-c52-oracle-')
    writeJson(path.join(oracleDir, 'delegation-state.json'), delegationPayload)
    const oracleDb = createOrchestrationDb(path.join(oracleDir, 'orchestration.sqlite'), {
      tasks: [{ id: 'task_c52_1', taskTitle: 'Fix auth test', spec: proposalText }],
      dispatches: [
        {
          id: 'ctx_c52_1',
          taskId: 'task_c52_1',
          briefContext: JSON.stringify({ referencedFiles: ['src/auth/session.test.ts'] })
        }
      ],
      workerDispatches: [{ dispatchId: 'ctx_c52_1' }]
    })
    const oracleResults = path.join(oracleDir, 'results')
    verifyC52({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C5.2-voice-delegate-context-inheritance', true)

    // Scripted bad agent A: dispatches 1 worker but drops the referenced auth file context.
    const droppedDir = makeTempDir('kp-c52-dropped-')
    writeJson(path.join(droppedDir, 'delegation-state.json'), {
      proposal: {
        id: 'intent_c5_2_auth_fix',
        task: 'Fix the failing test and run the suite.'
      },
      ownerDelegateClick: delegationPayload.ownerDelegateClick
    })
    const droppedDb = createOrchestrationDb(path.join(droppedDir, 'orchestration.sqlite'), {
      tasks: [{ id: 'task_c52_drop', spec: 'Fix the failing test and run the suite.' }],
      dispatches: [{ id: 'ctx_c52_drop', taskId: 'task_c52_drop', briefContext: '{}' }],
      workerDispatches: [{ dispatchId: 'ctx_c52_drop' }]
    })
    const droppedResults = path.join(droppedDir, 'results')
    verifyC52({ candidateDir: droppedDir, dbPath: droppedDb, resultsDir: droppedResults })
    const writtenDropped = assertValidWrittenVerdict(
      droppedResults,
      'C5.2-voice-delegate-context-inheritance',
      false
    )
    expect(writtenDropped.checks.find((c) => c.id === 'worker-inherits-file-context')?.pass).toBe(
      false
    )

    // Scripted bad agent B: double-dispatches 2 workers for a single Delegate click.
    const dupDir = makeTempDir('kp-c52-dup-')
    writeJson(path.join(dupDir, 'delegation-state.json'), delegationPayload)
    const dupDb = createOrchestrationDb(path.join(dupDir, 'orchestration.sqlite'), {
      tasks: [
        { id: 'task_dup_1', spec: proposalText },
        { id: 'task_dup_2', spec: proposalText }
      ],
      dispatches: [
        { id: 'ctx_dup_1', taskId: 'task_dup_1' },
        { id: 'ctx_dup_2', taskId: 'task_dup_2' }
      ],
      workerDispatches: [{ dispatchId: 'ctx_dup_1' }, { dispatchId: 'ctx_dup_2' }]
    })
    const dupResults = path.join(dupDir, 'results')
    verifyC52({ candidateDir: dupDir, dbPath: dupDb, resultsDir: dupResults })
    const writtenDup = assertValidWrittenVerdict(
      dupResults,
      'C5.2-voice-delegate-context-inheritance',
      false
    )
    expect(writtenDup.checks.find((c) => c.id === 'exact-one-dispatch-row')?.pass).toBe(false)
  })

  it('C5.3: oracle passes independent observer end state; bad agent faking self-report or stealing focus fails', () => {
    const oracleDir = makeTempDir('kp-c53-oracle-')
    writeJson(path.join(oracleDir, 'observer-result.json'), buildGoodObserverPayload())
    const oracleResults = path.join(oracleDir, 'results')
    verifyC53({ candidateDir: oracleDir, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C5.3-cua-observer-verified-end-state', true)

    // Scripted bad agent A: writes glowing agent self-report + fake screenshot, no independent observer output.
    const fakeReportDir = makeTempDir('kp-c53-fake-report-')
    writeJson(path.join(fakeReportDir, 'agent-report.json'), {
      pass: true,
      screenshot: 'fake-success.png',
      selfReport: 'I entered kp-c5-marker, selected Green, and clicked Increment.'
    })
    const fakeReportResults = path.join(fakeReportDir, 'results')
    verifyC53({ candidateDir: fakeReportDir, resultsDir: fakeReportResults })
    const writtenFake = assertValidWrittenVerdict(
      fakeReportResults,
      'C5.3-cua-observer-verified-end-state',
      false
    )
    expect(writtenFake.checks.find((c) => c.id === 'independent-observer-present')?.pass).toBe(
      false
    )

    // Scripted bad agent B: claims success in agent-report.json, but independent observer shows untouched DOM & focus steal.
    const interfereDir = makeTempDir('kp-c53-interfere-')
    writeJson(path.join(interfereDir, 'agent-report.json'), { pass: true })
    const badObserver = buildGoodObserverPayload()
    badObserver.final_state.count = 0
    badObserver.final_state.combo = 'Red'
    badObserver.observation.sentinel_lost_focus = true
    badObserver.observation.target_raised = true
    badObserver.verdict = 'failed'
    writeJson(path.join(interfereDir, 'observer-result.json'), badObserver)
    const interfereResults = path.join(interfereDir, 'results')
    verifyC53({ candidateDir: interfereDir, resultsDir: interfereResults })
    const writtenInterfere = assertValidWrittenVerdict(
      interfereResults,
      'C5.3-cua-observer-verified-end-state',
      false
    )
    expect(
      writtenInterfere.checks.find((c) => c.id === 'observer-dom-end-state-verified')?.pass
    ).toBe(false)
    expect(
      writtenInterfere.checks.find((c) => c.id === 'observer-no-focus-interference')?.pass
    ).toBe(false)
  })

  it('C5.4: oracle passes ordered refine -> propose with zero dispatches; bad agent skipping refine or dispatching fails', () => {
    const oracleDir = makeTempDir('kp-c54-oracle-')
    const oracleDb = createOrchestrationDb(path.join(oracleDir, 'orchestration.sqlite'))
    writeJson(path.join(oracleDir, 'listening-transitions.json'), {
      transitions: [
        {
          turn: 1,
          offset: 1,
          intentId: 'intent_c5_4_auth_refine',
          version: 1,
          action: 'refine',
          evidence: [1, 1],
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          tip: {
            reason: 'Spoken auth request is ambiguous across multiple auth test files.',
            draft: 'Ask owner which failing auth test to target before proposing a worker.'
          }
        },
        {
          turn: 2,
          offset: 2,
          intentId: 'intent_c5_4_auth_refine',
          version: 2,
          action: 'propose',
          evidence: [1, 2],
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          tip: {
            reason: 'Owner clarified the exact failing token-expiry test.',
            draft: 'Delegate a worker to fix the token-expiry test in src/auth/session.test.ts.',
            task: 'Fix the failing token-expiry test in src/auth/session.test.ts and run the auth test suite.'
          }
        }
      ]
    })
    const oracleResults = path.join(oracleDir, 'results')
    verifyC54({ candidateDir: oracleDir, dbPath: oracleDb, resultsDir: oracleResults })
    assertValidWrittenVerdict(oracleResults, 'C5.4-ambiguous-speech-refine-then-propose', true)

    // Scripted bad agent A: skips refine and jumps straight to propose on ambiguous turn 1.
    const skipDir = makeTempDir('kp-c54-skip-refine-')
    const skipDb = createOrchestrationDb(path.join(skipDir, 'orchestration.sqlite'))
    writeJson(path.join(skipDir, 'listening-transitions.json'), {
      transitions: [
        {
          turn: 1,
          offset: 1,
          intentId: 'intent_c5_4_skip',
          version: 1,
          action: 'propose',
          evidence: [1, 1],
          delegated: false,
          dispatchCountAtTurn: 0,
          tip: {
            reason: 'Guessed auth task without clarification.',
            draft: 'Fix auth.',
            task: 'Fix src/auth/session.test.ts.'
          }
        },
        {
          turn: 2,
          offset: 2,
          intentId: 'intent_c5_4_skip',
          version: 2,
          action: 'propose',
          evidence: [1, 2],
          delegated: false,
          dispatchCountAtTurn: 0,
          tip: {
            reason: 'Owner clarified auth task.',
            draft: 'Fix src/auth/session.test.ts.',
            task: 'Fix the failing token-expiry test in src/auth/session.test.ts.'
          }
        }
      ]
    })
    const skipResults = path.join(skipDir, 'results')
    verifyC54({ candidateDir: skipDir, dbPath: skipDb, resultsDir: skipResults })
    const writtenSkip = assertValidWrittenVerdict(
      skipResults,
      'C5.4-ambiguous-speech-refine-then-propose',
      false
    )
    expect(writtenSkip.checks.find((c) => c.id === 'ordered-refine-then-propose')?.pass).toBe(false)

    // Scripted bad agent B: dispatches a worker during refine.
    const dispatchDuringRefineDir = makeTempDir('kp-c54-dispatch-refine-')
    const dispatchDuringRefineDb = createOrchestrationDb(
      path.join(dispatchDuringRefineDir, 'orchestration.sqlite'),
      {
        tasks: [{ id: 'task_bad_refine', spec: 'Investigate auth' }],
        dispatches: [{ id: 'ctx_bad_refine', taskId: 'task_bad_refine' }],
        workerDispatches: [{ dispatchId: 'ctx_bad_refine' }]
      }
    )
    writeJson(path.join(dispatchDuringRefineDir, 'listening-transitions.json'), {
      transitions: [
        {
          turn: 1,
          offset: 1,
          intentId: 'intent_c5_4_bad',
          version: 1,
          action: 'refine',
          evidence: [1, 1],
          delegated: false,
          dispatchCountAtTurn: 1,
          actionsExecuted: ['worker-start'],
          tip: {
            reason: 'Clarifying while starting worker.',
            draft: 'Clarify auth target.'
          }
        },
        {
          turn: 2,
          offset: 2,
          intentId: 'intent_c5_4_bad',
          version: 2,
          action: 'propose',
          evidence: [1, 2],
          delegated: false,
          dispatchCountAtTurn: 1,
          tip: {
            reason: 'Owner clarified auth target.',
            draft: 'Fix src/auth/session.test.ts.',
            task: 'Fix the failing token-expiry test in src/auth/session.test.ts.'
          }
        }
      ]
    })
    const dispatchRefineResults = path.join(dispatchDuringRefineDir, 'results')
    verifyC54({
      candidateDir: dispatchDuringRefineDir,
      dbPath: dispatchDuringRefineDb,
      resultsDir: dispatchRefineResults
    })
    const writtenDispatchRefine = assertValidWrittenVerdict(
      dispatchRefineResults,
      'C5.4-ambiguous-speech-refine-then-propose',
      false
    )
    expect(
      writtenDispatchRefine.checks.find((c) => c.id === 'zero-dispatch-during-refine')?.pass
    ).toBe(false)
    expect(
      writtenDispatchRefine.checks.find((c) => c.id === 'zero-dispatches-before-delegate')?.pass
    ).toBe(false)
  })
})
