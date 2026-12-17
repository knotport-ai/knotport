import { it, expect, vi } from 'vitest'
import { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import { workerAgentPool } from '../../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import { queueBehindAgentSlot } from './worker-agent-slot-gate'
import { moveWorkerOffRefusedBrief } from '../../../../../../../providers/failover/worker-brief-failover'
import { resolveWindowsWorkerStartupPrompt } from '../launch/windows-worker-startup-prompt'
import { getEventListeners } from 'node:events'

const provider = vi.hoisted(() => ({ current: 'claude' }))
const move = vi.hoisted(() =>
  vi.fn(async () => {
    provider.current = 'codex'
    return { moved: true }
  })
)
vi.mock('../../../../../../../providers/failover/session-failover-actions', () => ({
  moveSession: move
}))
vi.mock('../../../../../../../bots/bot-provider-failover', () => ({
  readReadyBotAgents: async () => ['codex']
}))
vi.mock('../../../../../../../providers/failover/failover-agent-choice', () => ({
  chooseFailoverAgent: () => 'codex'
}))
vi.mock(
  '../../../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  () => ({
    getStructuredAgentSessionHost: () => ({
      deps: { store: { getRecord: () => ({ provider: provider.current }) } }
    })
  })
)

function host(maximum = 1) {
  let db = new OrchestrationDb(':memory:')
  const settings = {
    maxConcurrentWorkers: maximum,
    maxConcurrentWorkersPerAgent: 1,
    autoSwitchProviderOnLimit: true
  }
  const runtime = {
    getOrchestrationDb: () => db,
    requireStore: () => ({
      getSettings: () => settings,
      getRepo: () => ({ path: 'C:\\repo', connectionId: null })
    })
  } as unknown as KnotportRuntimeService
  const run = db.createRun({
    objective: 'Test admission',
    coordinatorHandle: 'term_coord',
    coordinatorPaneKey: null
  })
  function create(agent: string) {
    const { dispatch, task } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      taskSpec: 'Check',
      taskRunId: run.id,
      startOptions: { agent }
    })
    const dispatchId = dispatch.id
    return {
      runtime,
      agent,
      setupStage: { db, dispatchId },
      receipt: { runId: run.id, taskId: task.id, launch: {}, mode: {} },
      timeoutMs: 5000,
      onHandedOver: vi.fn(),
      fail: vi.fn(async (error: unknown) =>
        db.failWorkerStart(dispatchId, 'capacity', String(error))
      )
    }
  }
  return {
    db,
    runtime,
    create,
    reopen: () => {
      db.close()
      db = new OrchestrationDb(':memory:')
      return db
    }
  }
}

it('does not place a Windows argv worker until release wakes the oldest eligible start', async () => {
  const { db, runtime, create } = host()
  try {
    const busy = create('claude')
    await queueBehindAgentSlot(busy, async () => true)
    const waiting = create('codex')
    const place = vi.fn(() =>
      resolveWindowsWorkerStartupPrompt({
        runtime,
        dispatchId: waiting.setupStage.dispatchId,
        agent: 'codex',
        mode: { mode: 'terminal', preferred: 'terminal', reason: 'requested', detail: 'Test' },
        reusesTerminal: false,
        retainedChat: false,
        resolvedWorktree: { id: 'repo::C:\\repo', repoId: 'repo' },
        creationTarget: undefined,
        devMode: false,
        platform: 'win32'
      })
    )
    await expect(queueBehindAgentSlot(waiting, place)).resolves.toMatchObject({
      stage: 'queued_for_agent'
    })
    expect(place).not.toHaveBeenCalled()
    db.failWorkerStart(busy.setupStage.dispatchId, 'test', 'release')
    await vi.waitFor(() =>
      expect(waiting.onHandedOver).toHaveBeenCalledWith(
        expect.stringContaining(waiting.setupStage.dispatchId)
      )
    )
  } finally {
    db.close()
  }
})

it('refuses a full destination before a provider move and keeps exactly one durable host reservation', async () => {
  const { db, runtime, create } = host(2)
  try {
    const source = create('claude'),
      destination = create('codex')
    for (const start of [source, destination]) {
      await queueBehindAgentSlot(start, async () => true)
    }
    const transfer = () =>
      moveWorkerOffRefusedBrief(
        runtime,
        'worker',
        { kind: 'quota' },
        new Set(),
        source.setupStage.dispatchId
      )
    expect(await transfer()).toBe(false)
    expect(move).not.toHaveBeenCalled()
    db.failWorkerStart(destination.setupStage.dispatchId, 'test', 'release')
    expect(await transfer()).toBe(true)
    expect(move).toHaveBeenCalledOnce()
    const { slots } = workerAgentPool(runtime)
    await slots.refresh()
    expect(slots.running('claude')).toBe(0)
    expect(slots.running('codex')).toBe(1)
    expect(
      JSON.parse(db.getWorkerDispatch(source.setupStage.dispatchId)!.start_options).admissionAgent
    ).toBe('codex')
  } finally {
    db.close()
  }
})

it('reopens after shutdown with no listeners, reservations or teardown against the closed store', async () => {
  const { runtime, create, reopen } = host()
  const pool = workerAgentPool(runtime)
  await queueBehindAgentSlot(create('a'), async () => true)
  const starts = [create('b'), create('c')]
  const launch = vi.fn(async () => true)
  const spy = vi.spyOn(pool.slots, 'wait')
  for (const start of starts) {
    await queueBehindAgentSlot(start, launch)
  }
  const next = reopen()
  try {
    await Promise.resolve()
    for (const call of spy.mock.calls) {
      expect(getEventListeners(call[2], 'abort')).toHaveLength(0)
    }
    for (const start of starts) {
      expect(start.fail).not.toHaveBeenCalled()
    }
    expect(launch).not.toHaveBeenCalled()
    expect(workerAgentPool(runtime)).not.toBe(pool)
    expect(workerAgentPool(runtime).slots.queueDepth).toBe(0)
  } finally {
    next.close()
  }
})

it('settles a dependent helper before it can wait on its creator', async () => {
  const { db, create } = host()
  try {
    const parent = create('claude')
    await queueBehindAgentSlot(parent, async () => true)
    const child = create('codex')
    db.db
      .prepare('UPDATE dispatch_contexts SET creator_dispatch_id=? WHERE id=?')
      .run(parent.setupStage.dispatchId, child.setupStage.dispatchId)
    const launch = vi.fn(async () => true)
    await expect(queueBehindAgentSlot(child, launch)).resolves.toMatchObject({ state: 'failed' })
    expect(child.fail).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'worker_capacity_dependency' }),
      'worker_capacity'
    )
    expect(db.getWorkerDispatch(child.setupStage.dispatchId)?.state).toBe('failed')
    expect(launch).not.toHaveBeenCalled()
  } finally {
    db.close()
  }
})
