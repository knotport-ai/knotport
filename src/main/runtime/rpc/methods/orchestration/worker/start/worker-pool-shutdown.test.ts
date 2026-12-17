import * as readiness from '../../../../../terminal/wait/launched-agent-composer-readiness'
import { queueBehindAgentSlot } from './readiness/worker-agent-slot-gate'
import { handOverWhenReady } from './readiness/placed-worker-readiness'
import { EXISTING_WORKTREE_SETUP } from './placement/worker-start-agent-placement'
import { createWorkerLaunchReceipt } from './launch/worker-launch-preferences'
import { it, expect, vi } from 'vitest'
import { createWorkerReleaseFixture } from '../release/worker-release.test-fixture'
import { workerAgentPool } from '../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import {
  shutdownWorkerPool,
  PoolClosed
} from '../../../../../orchestration/workers/agent-slots/worker-pool-lifetime'
import { registerKnotportdRuntimeShutdownSteps } from '../../../../../../knotportd/host-runtime/knotportd-runtime-attachments'
import { BackendServiceLifetime } from '../../../../../../backend/service-composition'
import type { RuntimeStore } from '../../../../../construction/runtime-store-contract'
import { registerWorkerStartWait, afterWorkerStartWait } from './readiness/worker-start-waits'

const telemetry = vi.hoisted(() => ({ stop: vi.fn() }))
vi.mock('../../../../../../native-backend/resource-telemetry', () => ({
  ResourceTelemetryClient: class {
    subscribe() {
      return telemetry.stop
    }
  }
}))
it.each(['close', 'headless'])('suppresses full RPC post-receipt callbacks on %s', async (mode) => {
  const { runtime, db, activeRunId, call } = createWorkerReleaseFixture()
  const off = vi.fn()
  vi.spyOn(runtime, 'peekStore').mockReturnValue({
    getSettings: () => ({ maxConcurrentWorkers: 1, adaptiveWorkerConcurrency: true }),
    onSettingsChanged: () => off
  } as unknown as RuntimeStore)
  const life = new BackendServiceLifetime()
  registerKnotportdRuntimeShutdownSteps(runtime, (cleanup) => life.add(cleanup))
  const busy = db.createStartingWorkerDispatch({
    runtimeEpoch: runtime.getRuntimeId(),
    taskSpec: 'Busy',
    taskRunId: activeRunId,
    creator: { kind: 'system' },
    maxDepth: 5,
    startOptions: { agent: 'claude' }
  })
  const pool = workerAgentPool(runtime)
  await pool.slots.wait('claude', busy.dispatch.id, new AbortController().signal)
  const task = db.createTask({ spec: 'Check placement', runId: activeRunId })
  const receipt = await call('orchestration.workerStart', {
    task: task.id,
    from: 'term_coord',
    agent: 'codex'
  })
  expect(receipt).toMatchObject({ stage: 'queued_for_agent' })
  const after = vi.fn()
  afterWorkerStartWait((receipt as { dispatchId: string }).dispatchId, 'check', after)
  const reads = vi.spyOn(db, 'getDispatchContextById')
  if (mode === 'close') {
    db.close()
  } else {
    await life.stop()
    shutdownWorkerPool(runtime)
    expect(() => workerAgentPool(runtime)).toThrow(PoolClosed)
    expect(db.getTask(task.id)).toBeDefined()
  }
  await new Promise((resolve) => setImmediate(resolve))
  expect(reads).not.toHaveBeenCalled()
  expect(after).not.toHaveBeenCalled()
  expect(pool.slots.closed).toBe(true)
  expect(pool.slots.queueDepth).toBe(0)
  expect(off).toHaveBeenCalledOnce()
  expect(telemetry.stop).toHaveBeenCalled()
  expect(runtime.createTerminal).not.toHaveBeenCalled()
  if (mode === 'headless') {
    db.close()
  }
})
it('observes a rejected asynchronous post-wait callback exactly once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    registerWorkerStartWait('queued', async () => {}, new AbortController().signal)
    const fail = async () => {
      throw new Error('Callback rejected')
    }
    afterWorkerStartWait('queued', 'check', fail)
    afterWorkerStartWait('queued', 'check', fail)
    await new Promise((resolve) => setImmediate(resolve))
    expect(warn).toHaveBeenCalledOnce()
  } finally {
    warn.mockRestore()
  }
})

it.each(['sign-in', 'reused'])(
  'retires delayed %s readiness without a closed read or callback',
  async (mode) => {
    const { runtime, db, activeRunId } = createWorkerReleaseFixture()
    const reused = mode === 'reused'
    const { dispatch, task } = db.createStartingWorkerDispatch({
      runtimeEpoch: runtime.getRuntimeId(),
      taskSpec: 'Check readiness',
      taskRunId: activeRunId,
      creator: { kind: 'system' },
      maxDepth: 5,
      startOptions: { agent: 'codex' }
    })
    const pending =
      Promise.withResolvers<Awaited<ReturnType<typeof readiness.waitForWorkerAgentReady>>>()
    const screen = Promise.withResolvers<Awaited<ReturnType<typeof runtime.readTerminal>>>()
    const ready = {
      handle: 'term_worker',
      condition: 'tui-idle' as const,
      satisfied: true,
      status: 'running' as const,
      exitCode: null
    }
    const wait = vi.spyOn(readiness, 'waitForWorkerAgentReady')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let closed = false
    try {
      if (reused) {
        wait.mockRejectedValueOnce(new Error('timeout')).mockReturnValueOnce(pending.promise)
      } else {
        wait.mockResolvedValueOnce({
          ...ready,
          satisfied: false,
          blockedReason: 'agent-sign-in-prompt'
        })
        vi.mocked(runtime.readTerminal).mockReturnValueOnce(screen.promise)
      }
      const handOver = vi.fn(async () => true)
      const args = {
        runtime,
        structuredSession: null,
        workerChat: false,
        setupStage: {
          db,
          dispatchId: dispatch.id,
          worktreeId: 'repo::worktree',
          terminalHandle: 'term_worker',
          setup: EXISTING_WORKTREE_SETUP,
          effects: []
        },
        readiness: { agent: 'codex' as const, reusesTerminal: reused },
        timeoutMs: 1000,
        readinessDeadline: Date.now() + 1000,
        launchedAt: Date.now(),
        receipt: {
          runId: activeRunId,
          taskId: task.id,
          launch: createWorkerLaunchReceipt({ agent: 'codex' }),
          mode: {
            mode: 'terminal',
            preferred: 'terminal',
            reason: 'requested',
            detail: 'Test'
          } as const
        },
        onSetupFailed: vi.fn(),
        handOver,
        bindTerminal: vi.fn(),
        onHandedOver: vi.fn(),
        fail: vi.fn(async () => false)
      }
      const launch = () => handOverWhenReady(args)
      const receipt = await (reused
        ? launch()
        : queueBehindAgentSlot({ ...args, agent: 'codex' }, launch))
      expect(receipt).toMatchObject({ stage: 'awaiting_agent' })
      if (reused) {
        expect(wait).toHaveBeenCalledTimes(2)
      } else {
        expect(runtime.readTerminal).toHaveBeenCalledTimes(2)
      }
      const after = vi.fn()
      afterWorkerStartWait(dispatch.id, 'helper-stop', after)
      const contextRead = vi.spyOn(db, 'getDispatchContextById')
      const workerRead = vi.spyOn(db, 'getWorkerDispatch')
      db.close()
      closed = true
      pending.resolve(ready)
      screen.resolve({
        handle: 'term_worker',
        status: 'running',
        tail: ['Sign in'],
        truncated: false,
        nextCursor: '1'
      })
      await new Promise((resolve) => setImmediate(resolve))
      expect(contextRead).not.toHaveBeenCalled()
      expect(workerRead).not.toHaveBeenCalled()
      expect(handOver).not.toHaveBeenCalled()
      expect(args.fail).not.toHaveBeenCalled()
      expect(args.onHandedOver).not.toHaveBeenCalled()
      expect(after).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      if (!closed) {
        db.close()
      }
      wait.mockRestore()
      warn.mockRestore()
    }
  }
)
