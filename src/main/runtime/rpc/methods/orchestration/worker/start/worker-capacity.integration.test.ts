import { expect, it, vi } from 'vitest'
import { createWorkerReleaseFixture } from '../release/worker-release.test-fixture'
import { workerAgentPool } from '../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import { orchestrationReader } from '../../../../../orchestration/db/reader-worker/orchestration-reader-client'

it('reserves before RPC placement and settles a reader error without creating a surface', async () => {
  const { db, runtime, activeRunId, call } = createWorkerReleaseFixture()
  const reader = orchestrationReader()
  const original = reader.read.bind(reader)
  type ReadName = Parameters<typeof reader.read>[1]
  const read = vi.spyOn(reader, 'read').mockImplementation(async (connection, name, args) => {
    if (name === 'workerOccupancy') {
      throw new Error('Reader unavailable')
    }
    return original<ReadName>(connection, name, args)
  })
  try {
    const task = db.createTask({ spec: 'Check placement', runId: activeRunId })
    const receipt = await call('orchestration.workerStart', {
      task: task.id,
      from: 'term_coord',
      agent: 'codex'
    })
    expect(receipt).toMatchObject({ state: 'failed', blockedReason: 'worker_capacity_unavailable' })
    expect(runtime.createTerminal).not.toHaveBeenCalled()
    expect(workerAgentPool(runtime).slots.queueDepth).toBe(0)
  } finally {
    read.mockRestore()
    db.close()
  }
})

it('queues an RPC before terminal creation, then places it on a worker transition', async () => {
  const { db, runtime, activeRunId, call } = createWorkerReleaseFixture()
  try {
    const { slots } = workerAgentPool(runtime)
    const busy: string[] = []
    for (let i = 0; i < Math.min(3, workerAgentPool(runtime).governor.effectiveLimit); i++) {
      const { dispatch } = db.createStartingWorkerDispatch({
        taskSpec: 'Existing worker',
        taskRunId: activeRunId,
        creator: { kind: 'system' },
        maxDepth: 5,
        startOptions: { agent: 'codex' }
      })
      await slots.wait('codex', dispatch.id, new AbortController().signal)
      busy.push(dispatch.id)
    }
    const task = db.createTask({ spec: 'Check placement', runId: activeRunId })
    await expect(
      call('orchestration.workerStart', { task: task.id, from: 'term_coord', agent: 'codex' })
    ).resolves.toMatchObject({ state: 'starting', stage: 'queued_for_agent' })
    expect(runtime.createTerminal).not.toHaveBeenCalled()
    db.failWorkerStart(busy[0], 'test', 'release')
    await vi.waitFor(() => expect(runtime.sendTerminalAgentPrompt).toHaveBeenCalledOnce())
    expect(runtime.createTerminal).toHaveBeenCalledOnce()
  } finally {
    db.close()
  }
})
