import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { setImmediate as yieldToRuntime } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { registerPty, unregisterPty } from '../../../memory/pty-registry'
import { KnotportRuntimeWithBuildPtyTerminalSummary } from '../../terminal/query/pty-terminal-summary'
import { OrchestrationDb } from '../db/orchestration-db'
import {
  orchestrationReader,
  OrchestrationReaderClient
} from '../db/reader-worker/orchestration-reader-client'
import { createRootDispatch } from '../db/root-dispatch-test-fixture'
import { reservations } from './shadow-leases'

function graph() {
  const handle = { handle: 'term', ptyId: 'p', runtimeId: 'runtime', worktreeId: 'w' }
  const pty = {
    ptyId: 'p',
    incarnationId: 'new',
    worktreeId: 'w',
    connected: true,
    connectionId: null
  }
  const state = {
    runtimeId: 'runtime',
    handles: new Map([['term', handle]]),
    handleByPtyId: new Map([['p', 'term']]),
    handleByPtyIncarnation: new Map(),
    ptysById: new Map([['p', pty]]),
    setPtyHandle: vi.fn(),
    issuePtyHandle: vi.fn(),
    deliverPendingMessagesForPty: vi.fn()
  }
  const terminalIdentity = {
    handles: state.handles,
    reverse: state.handleByPtyId,
    incarnations: state.handleByPtyIncarnation,
    ptys: state.ptysById
  }
  return {
    state,
    readBoundLocalPty: KnotportRuntimeWithBuildPtyTerminalSummary.prototype.readBoundLocalPty.bind({
      ...state,
      terminalIdentity
    })
  }
}

it('leaves handle graphs and mail untouched on mismatched, partial and remote evidence', async () => {
  const db = new OrchestrationDb(':memory:')
  registerPty({ ptyId: 'p', pid: 77, sessionId: null, worktreeId: 'w', paneKey: null })
  try {
    const task = db.createTask({ runId: 'run_legacy_local', spec: 'test' })
    const dispatch = createRootDispatch(db, task.id, 'term', undefined, undefined, 'p:old')
    db.db.prepare('UPDATE runs SET legacy=0 WHERE id=?').run(task.run_id)
    db.db.prepare("UPDATE dispatch_contexts SET status='dispatched' WHERE id=?").run(dispatch.id)
    const signal = new AbortController().signal
    for (const problem of [
      'mismatch',
      'missing',
      'reverse',
      'unbound',
      'remote',
      'disconnected',
      'retained'
    ]) {
      const runtime = graph()
      const { state } = runtime
      if (problem === 'missing') {
        state.handles.clear()
      }
      if (problem === 'reverse') {
        state.handleByPtyId.set('p', 'other')
      }
      if (problem === 'unbound') {
        state.handleByPtyId.clear()
      }
      if (problem === 'remote') {
        Object.assign(state.ptysById.get('p')!, { connectionId: 'remote' })
      }
      if (problem === 'disconnected') {
        state.ptysById.get('p')!.connected = false
      }
      if (problem === 'retained') {
        state.handleByPtyIncarnation.set('p', { handle: 'other', incarnationId: 'old' })
      }
      const maps = [
        state.handles,
        state.handleByPtyId,
        state.handleByPtyIncarnation,
        state.ptysById
      ]
      const before = structuredClone(maps)
      if (problem !== 'mismatch') {
        expect(runtime.readBoundLocalPty('term')).toBeNull()
      }
      expect(await reservations(db, runtime, signal)).toMatchObject([{ pid: null }])
      await yieldToRuntime()
      expect(maps).toEqual(before)
      expect(state.setPtyHandle).not.toHaveBeenCalled()
      expect(state.issuePtyHandle).not.toHaveBeenCalled()
      expect(state.deliverPendingMessagesForPty).not.toHaveBeenCalled()
    }
    const runtime = graph()
    db.db
      .prepare("INSERT INTO worker_dispatches(dispatch_id,stage) VALUES(?,'queued_for_agent')")
      .run(dispatch.id)
    expect(await reservations(db, runtime, signal)).toEqual([])
    db.db
      .prepare("UPDATE worker_dispatches SET stage='awaiting_agent' WHERE dispatch_id=?")
      .run(dispatch.id)
    db.db
      .prepare("UPDATE dispatch_contexts SET status='pending',process_incarnation=NULL WHERE id=?")
      .run(dispatch.id)
    expect(await reservations(db, runtime, signal)).toEqual([])
    db.db
      .prepare("UPDATE dispatch_contexts SET process_incarnation='p:new' WHERE id=?")
      .run(dispatch.id)
    expect(await reservations(db, runtime, signal)).toMatchObject([
      { task: task.id, owner: dispatch.id, pid: 77 }
    ])
    db.db
      .prepare("UPDATE worker_dispatches SET state='stopped' WHERE dispatch_id=?")
      .run(dispatch.id)
    expect(await reservations(db, runtime, signal)).toEqual([])
  } finally {
    unregisterPty('p')
    db.close()
  }
})

it('allows dispatch during a slow reader and yields and cancels a 10,000-row identity walk', async () => {
  const db = new OrchestrationDb(':memory:')
  const controller = new AbortController()
  const runtime = graph()
  const lookups = vi.spyOn(runtime, 'readBoundLocalPty')
  const rows = Array.from({ length: 10000 }, (_, index) => ({
    id: String(index),
    task: 'task',
    handle: 'term',
    incarnation: 'p:new',
    workspace: 'w',
    awaiting: false,
    agent: null
  }))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = vi.spyOn(orchestrationReader(), 'read').mockImplementation(async () => {
    await gate
    return rows
  })
  const prepare = vi.spyOn(db.db, 'prepare')
  try {
    const pending = reservations(db, runtime, controller.signal)
    expect(read).toHaveBeenCalledWith(db, 'shadowDispatches', null, controller.signal)
    await yieldToRuntime()
    expect(prepare).not.toHaveBeenCalled()
    const task = db.createTask({ runId: 'run_legacy_local', spec: 'ordinary dispatch' })
    expect(createRootDispatch(db, task.id, 'other').task_id).toBe(task.id)
    expect(lookups).not.toHaveBeenCalled()
    release()
    await yieldToRuntime()
    expect(lookups.mock.calls.length).toBe(64)
    controller.abort()
    await expect(pending).rejects.toThrow()
    expect(lookups.mock.calls.length).toBe(64)
  } finally {
    read.mockRestore()
    prepare.mockRestore()
    db.close()
  }
})

it.runIf(process.env.KNOTPORT_TEST_BUILT_READER === '1')(
  'runs the shadow query in the built reader without preparing SQL on the writer',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'lease-reader-'))
    const db = new OrchestrationDb(join(root, 'orchestration.db'))
    const reader = new OrchestrationReaderClient(
      () =>
        new Worker(join(process.cwd(), 'out/main/orchestration-reader-entry.js'), { execArgv: [] })
    )
    try {
      const task = db.createTask({ runId: 'run_legacy_local', spec: 'reader test' })
      const dispatch = createRootDispatch(db, task.id, 'term', undefined, undefined, 'p:new')
      db.db.prepare('UPDATE runs SET legacy=0 WHERE id=?').run(task.run_id)
      db.db.prepare("UPDATE dispatch_contexts SET status='dispatched' WHERE id=?").run(dispatch.id)
      db.db
        .prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000)
       INSERT INTO dispatch_contexts(id,task_id,status) SELECT 'old-'||i,?,'completed' FROM n`)
        .run(task.id)
      const prepare = vi.spyOn(db.db, 'prepare')
      const rows = await reader.read(db, 'shadowDispatches', null)
      expect(prepare).not.toHaveBeenCalled()
      expect(rows).toMatchObject([
        { id: dispatch.id, task: task.id, handle: 'term', incarnation: 'p:new' }
      ])
    } finally {
      await reader.close()
      db.close()
      await rm(root, { recursive: true, force: true })
    }
  },
  15000
)
