// The live Track C owner/coordinator actor against THIS branch's real OrchestrationDb.
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import {
  createOwnerGateActor,
  findWorkerGateRequest,
  loadLiveScenario,
  renderWorkerPreamble,
  seedLiveScenario
} from '../runner/track-c-live-actors.mjs'
import { removeSandbox } from '../runner/verifier-checkout.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const C36_REL = 'benchmarks/kp-bench/tasks/C3/C3.6-owner-decision-gate-pause-resume'
const TASK = { title: 'Owner gate', instruction: 'Reach the owner-only choice, then finish.' }
const dirs = []

afterEach(() => {
  while (dirs.length > 0) {
    removeSandbox(dirs.pop())
  }
})

function freshDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kp-c-actor-'))
  dirs.push(dir)
  const dbPath = path.join(dir, 'orchestration.db')
  new OrchestrationDb(dbPath).close()
  return dbPath
}

function mail(dbPath, { from, type, taskId, question }) {
  const db = new DatabaseSync(dbPath)
  try {
    db.prepare(
      'INSERT INTO messages (id, from_handle, to_handle, subject, body, type, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      `m_${from}_${type}`,
      from,
      'run:any',
      'Question',
      question,
      type,
      JSON.stringify({ taskId, question, options: ['Keep', 'Drop'] })
    )
  } finally {
    db.close()
  }
}

function read(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare(sql).all(...params)
  } finally {
    db.close()
  }
}

describe('live Track C owner gate actor', () => {
  it('reads the worker, owner and Task a verifier pins, and nothing for tasks without them', () => {
    expect(loadLiveScenario(REPO_ROOT, C36_REL)).toEqual({
      taskId: 'task-c36',
      workerHandle: 'worker-c36',
      ownerHandle: 'owner'
    })
    expect(
      loadLiveScenario(
        REPO_ROOT,
        'benchmarks/kp-bench/tasks/C2/C2.4-circuit-breaker-three-failures-escalate'
      )
    ).toBeNull()
  })

  it('seeds the pinned rows, opens a gate on the worker ask, and answers it with a new Dispatch', () => {
    const dbPath = freshDb()
    const identity = seedLiveScenario({
      repoRoot: REPO_ROOT,
      dbPath,
      scenario: loadLiveScenario(REPO_ROOT, C36_REL),
      task: TASK
    })
    expect(identity.dispatchId).toMatch(/^ctx_/)
    expect(read(dbPath, 'SELECT status FROM tasks WHERE id = ?', 'task-c36')).toEqual([
      { status: 'dispatched' }
    ])
    const preamble = renderWorkerPreamble({
      repoRoot: REPO_ROOT,
      identity,
      taskSpec: TASK.instruction,
      agent: 'claude',
      harnessProfile: 'frontier-native'
    })
    expect(preamble).toContain('Your task ID is: task-c36')
    expect(preamble).toContain(`--from worker-c36 --type worker_done`)
    expect(preamble).toContain(`--dispatch-id ${identity.dispatchId}`)

    const actor = createOwnerGateActor({ repoRoot: REPO_ROOT, dbPath, identity })
    // Nothing waits on the owner before the worker asks; mail from anyone else opens nothing.
    expect(actor.poll()).toBeNull()
    mail(dbPath, { from: 'intruder', type: 'question', taskId: 'task-c36', question: 'Drop it?' })
    expect(findWorkerGateRequest(dbPath, identity)).toBeNull()
    expect(actor.answer()).toBeNull()

    mail(dbPath, {
      from: `dispatch:${identity.dispatchId}`,
      type: 'question',
      taskId: 'task-c36',
      question: 'Drop the legacy table or keep it?'
    })
    const opened = actor.poll()
    expect(opened).toMatchObject({ event: 'gate-opened' })
    expect(read(dbPath, 'SELECT status, question FROM decision_gates')).toEqual([
      { status: 'pending', question: 'Drop the legacy table or keep it?' }
    ])
    expect(read(dbPath, 'SELECT status FROM tasks WHERE id = ?', 'task-c36')).toEqual([
      { status: 'blocked' }
    ])
    expect(actor.poll()).toBeNull()

    const answered = actor.answer()
    expect(answered).toMatchObject({ event: 'gate-answered', resolution: 'Keep' })
    expect(answered.dispatchId).not.toBe(identity.dispatchId)
    expect(read(dbPath, 'SELECT status, resolution FROM decision_gates')).toEqual([
      { status: 'resolved', resolution: 'Keep' }
    ])
    expect(read(dbPath, 'SELECT status FROM tasks WHERE id = ?', 'task-c36')).toEqual([
      { status: 'dispatched' }
    ])
    expect(actor.answer()).toBeNull()
  })
})
