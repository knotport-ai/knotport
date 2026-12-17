import { expect, vi } from 'vitest'
import { eraseRpcMethods, isStreamingMethod, type RpcContext } from '../../../../core'
import { ORCHESTRATION_METHODS } from '../../orchestration'
import {
  coordinatorPaneKey,
  createWorkerReleaseFixture,
  isStartReceipt,
  type WorkerReleaseFixture
} from '../release/worker-release.test-fixture'

export function createRetryStartFixture() {
  const base: WorkerReleaseFixture = createWorkerReleaseFixture()
  const { db, runtime, activeRunId } = base
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the local repository lookup and launch defaults are needed here.
  vi.spyOn(runtime, 'requireStore').mockReturnValue({
    getRepoForHost: () => undefined,
    getSettings: () => ({})
  } as never)
  let seq = 0

  vi.spyOn(runtime, 'createTerminal').mockImplementation(async (_target, options) => {
    seq += 1
    return {
      handle: `term_worker_${seq}`,
      worktreeId: 'repo::worktree',
      title: options?.title ?? 'worker'
    }
  })
  vi.spyOn(runtime, 'getTerminalPaneKey').mockImplementation((handle) => {
    if (handle === 'term_coord') {
      return coordinatorPaneKey
    }
    const match = /^term_worker_(\d+)$/.exec(handle)
    return match ? `tab_worker_${match[1]}:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb` : null
  })
  vi.spyOn(runtime, 'getTerminalProcessIncarnation').mockImplementation((handle) => {
    const match = /^term_worker_(\d+)$/.exec(handle)
    return match ? `pty-worker-${match[1]}:11111111-1111-4111-8111-111111111111` : null
  })
  vi.spyOn(runtime, 'getOrchestrationDispatchAuthority').mockImplementation((handle) => {
    const paneKey = runtime.getTerminalPaneKey(handle)
    const processIncarnation = runtime.getTerminalProcessIncarnation(handle)
    if (!paneKey || !processIncarnation || handle === 'term_coord') {
      return null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker start reads only these authority fields.
    return {
      terminalHandle: handle,
      paneKey,
      processIncarnation,
      hostScope: { kind: 'local', hostId: 'local' }
    } as never
  })

  async function callStart(params: Record<string, unknown>, ctx: RpcContext = { runtime }) {
    const method = eraseRpcMethods(ORCHESTRATION_METHODS).find(
      (candidate) => candidate.name === 'orchestration.workerStart'
    )
    if (!method || isStreamingMethod(method)) {
      throw new Error('orchestration.workerStart not found')
    }
    return method.handler(method.params ? method.params.parse(params) : undefined, ctx)
  }

  async function startFailedAttempt(
    launch: { agent: string; model?: string; effort?: string },
    options: { releaseTerminal?: boolean } = {}
  ): Promise<{ taskId: string; dispatchId: string; terminalHandle: string }> {
    const task = db.createTask({ spec: 'retry launch defaults task', runId: activeRunId })
    const started = await callStart({
      task: task.id,
      from: 'term_coord',
      ...launch
    })
    if (!isStartReceipt(started)) {
      throw new Error('expected worker-start receipt')
    }
    expect(started.state).toBe('ready')
    expect(
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: started.dispatchId,
        outcome: 'failed',
        result: 'attempt failed'
      }).action
    ).toBe('settled')
    if (options.releaseTerminal !== false) {
      await releaseWorker(started.dispatchId)
    }
    return {
      taskId: task.id,
      dispatchId: started.dispatchId,
      terminalHandle: `term_worker_${seq}`
    }
  }

  async function releaseWorker(dispatchId: string): Promise<void> {
    await expect(
      base.call('orchestration.workerRelease', { dispatch: dispatchId })
    ).resolves.toMatchObject({ state: 'released' })
  }

  function nextWorkerHandle(): string {
    seq += 1
    return `term_worker_${seq}`
  }

  function stubOpenCode() {
    vi.spyOn(runtime, 'resolveOrchestrationAgentLauncher').mockImplementation((selector) =>
      selector === 'opencode' ? 'opencode' : undefined
    )
    vi.spyOn(runtime, 'waitForFreshWorkerComposer').mockImplementation(async (handle) => ({
      handle,
      condition: 'tui-idle',
      satisfied: true,
      status: 'running',
      exitCode: null
    }))
    return vi.spyOn(runtime, 'probeOrchestrationOpenCodeModelLaunchSupport')
  }

  return {
    db,
    runtime,
    activeRunId,
    callStart,
    startFailedAttempt,
    releaseWorker,
    nextWorkerHandle,
    stubOpenCode
  }
}
