import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { RuntimeAgentPromptWriteOptions } from '../../../../../terminal/input/agent-prompt-write-options'
import { prepareRuntimeLocalWorktreeSetup } from '../../../../../workspaces/creation/runtime-local-worktree-setup'
import { verifyFinalizedWorkerCheckout } from '../../../../../workspaces/startup/worker-finalized-checkout'
import {
  coordinatorPaneKey,
  createWorkerReleaseFixture,
  deferred,
  isStartReceipt
} from '../release/worker-release.test-fixture'

vi.mock('../../../../../workspaces/startup/worker-finalized-checkout', () => ({
  verifyFinalizedWorkerCheckout: vi.fn()
}))
vi.mock('../../../../../workspaces/creation/runtime-local-worktree-setup', () => ({
  prepareRuntimeLocalWorktreeSetup: vi.fn()
}))

const path = '/offline-worker-fixture/linked'
const worktreeId = `repo::${path}`
const originalInstance = 'original-checkout'
const replacementInstance = 'replacement-checkout'
const repo: Repo = {
  id: 'repo',
  path: '/offline-worker-fixture/primary',
  displayName: 'Fixture',
  badgeColor: 'blue',
  addedAt: 1,
  hookSettings: {
    mode: 'override',
    commandSourcePolicy: 'local-only',
    scripts: { setup: 'fixture', archive: '' }
  }
}

function rig(options: { setupSucceeded?: boolean; legacy?: boolean } = {}) {
  const { db, runtime, activeRunId, call } = createWorkerReleaseFixture()
  const timings: { setupPreparation?: () => Promise<void>; readiness?: () => Promise<void> } = {}
  const original = { instanceId: originalInstance }
  const replacement = { instanceId: replacementInstance }
  let catalog = original
  const replace = () => {
    catalog = replacement
  }
  const row = () => ({ id: worktreeId, repoId: repo.id, path, ...catalog }) as never
  const store = {
    getSettings: () => ({ nativeChatProviders: { aider: false } }),
    peekWorktreeMetaForHost: vi.fn((id, host) =>
      id === worktreeId && host === 'local' ? catalog : undefined
    )
  }
  vi.spyOn(runtime, 'requireStore').mockReturnValue(store as never)
  vi.spyOn(runtime, 'showManagedWorktree').mockImplementation(async () => row())
  vi.mocked(runtime.showManagedTerminalWorkspace).mockImplementation(async () => row())
  vi.spyOn(runtime, 'resolveRepoSelector').mockResolvedValue(repo)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Stub the runtime's protected Git-routing boundary.
  vi.spyOn(
    runtime as unknown as { getLocalGitExecutionOptionArgs: () => [] },
    'getLocalGitExecutionOptionArgs'
  ).mockReturnValue([])
  runtime.setPtyController({ spawn: vi.fn() } as never)
  vi.mocked(verifyFinalizedWorkerCheckout).mockResolvedValue(path)
  vi.mocked(prepareRuntimeLocalWorktreeSetup).mockImplementation(async (args) => {
    await timings.setupPreparation?.()
    args.beforeRunnerWrite?.()
    return { setup: { runnerScriptPath: '/offline-worker-fixture/runner', cwd: path } } as never
  })
  const setupWaiting = deferred<void>()
  const setupDone = deferred<{ exitCode: number }>()
  vi.spyOn(runtime, 'waitForSetupTerminalCompletion').mockImplementation(
    async (_id, _signal, marker) => {
      expect(marker).toBe(true)
      setupWaiting.resolve()
      return setupDone.promise
    }
  )
  const foreground = vi.spyOn(runtime, 'readLaunchedAgentForeground').mockResolvedValue('agent')
  vi.spyOn(runtime, 'subscribeToTerminalData').mockReturnValue(() => {})
  vi.spyOn(runtime, 'getTerminalPtyIdForHandle').mockReturnValue(null)
  vi.spyOn(runtime, 'waitForFreshWorkerComposer').mockImplementation(async (handle) => {
    await timings.readiness?.()
    return { handle, condition: 'tui-idle', status: 'running', satisfied: true, exitCode: null }
  })
  const setupTerminal = vi.fn()
  const provider = vi.fn()
  vi.mocked(runtime.createTerminal).mockImplementation(async (selector, opts) => {
    expect(selector).toBe(`id:${worktreeId}`)
    if (opts?.startupAgent) {
      provider()
      return { handle: 'term_worker', worktreeId, title: 'Worker' }
    }
    setupTerminal()
    return { handle: 'term_setup', worktreeId, title: 'Setup' }
  })
  const send = vi.fn()
  vi.mocked(runtime.sendTerminalAgentPrompt).mockImplementation(
    async (_handle, _text, opts: RuntimeAgentPromptWriteOptions) => {
      await opts.beforeWrite?.('pty_worker')
      send('paste')
      await opts.beforeWrite?.('pty_worker')
      send('submit')
      return { handle: 'term_worker', accepted: true, bytesWritten: 1 }
    }
  )
  const prior = db.createStartingWorkerDispatch({
    creator: { kind: 'terminal', handle: 'term_coord', paneKey: coordinatorPaneKey },
    maxDepth: 3,
    taskSpec: 'Check offline worker retry',
    taskRunId: activeRunId,
    startOptions: { agent: 'aider', worktree: `id:${worktreeId}`, resolvedWorktreeId: worktreeId }
  })
  const setupState = options.setupSucceeded ? 'succeeded' : 'failed'
  db.recordWorkerStage({
    dispatchId: prior.dispatch.id,
    worktreeId,
    stage: 'setup_wait',
    setupState,
    effects: [
      {
        kind: 'worktree',
        action: 'created',
        id: worktreeId,
        ...(options.legacy ? {} : { workspaceInstanceId: originalInstance })
      },
      { kind: 'setup', startupPolicy: 'wait-for-setup', effective: 'run', state: setupState }
    ]
  })
  db.failWorkerStart(prior.dispatch.id, 'setup_wait', 'Fixture failed before dispatch')
  let active: Promise<unknown> | undefined
  const retry = (withSetup: boolean, retryOf = prior.dispatch.id) =>
    call('orchestration.workerStart', {
      task: prior.task.id,
      from: 'term_coord',
      retryOf,
      ...(withSetup ? { setup: 'run' } : {})
    })
  const start = (withSetup = true) => {
    active = retry(withSetup)
    void active.catch(() => {})
    return active
  }
  const close = async () => {
    setupDone.resolve({ exitCode: 37 })
    await active?.catch(() => {})
    runtime.stopOrchestrationFederationRelay()
    db.close()
  }
  return {
    start,
    retry,
    createTerminal: vi.mocked(runtime.createTerminal),
    setupWaiting,
    setupDone,
    replace,
    provider,
    send,
    setupTerminal,
    timings,
    foreground,
    close
  }
}

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
  vi.restoreAllMocks()
})

async function reachSetup(probe: ReturnType<typeof rig>, result: Promise<unknown>) {
  await Promise.race([
    probe.setupWaiting.promise,
    result.then((receipt) => {
      throw new Error(`Retry settled before Setup: ${JSON.stringify(receipt)}`)
    })
  ])
}

describe('worker retry checkout instance', () => {
  it('refuses a same-id and same-path replacement during Setup before creating an agent terminal', async () => {
    const probe = rig()
    close = probe.close
    const result = probe.start()
    await reachSetup(probe, result)
    probe.replace()
    probe.setupDone.resolve({ exitCode: 0 })
    const failed = await result
    expect(failed).toMatchObject({
      state: 'failed',
      failedStage: 'setup_wait',
      lastError: expect.stringMatching(/replaced/)
    })
    expect(probe.setupTerminal).toHaveBeenCalledTimes(1)
    expect(probe.provider).not.toHaveBeenCalled()
    expect(probe.send).not.toHaveBeenCalled()
    if (!isStartReceipt(failed)) {
      throw new Error('Expected a worker failure receipt')
    }
    await expect(probe.retry(true, failed.dispatchId)).rejects.toThrow()
    expect(probe.setupTerminal).toHaveBeenCalledTimes(1)
  })

  it('succeeds once for the original instance and rejects a concurrent duplicate', async () => {
    const probe = rig()
    close = probe.close
    const result = probe.start()
    await reachSetup(probe, result)
    expect(probe.provider).not.toHaveBeenCalled()
    await expect(probe.retry(true)).rejects.toThrow()
    probe.setupDone.resolve({ exitCode: 0 })
    await expect(result).resolves.toMatchObject({ state: 'ready', setup: { state: 'succeeded' } })
    expect(probe.setupTerminal).toHaveBeenCalledTimes(1)
    expect(probe.provider).toHaveBeenCalledTimes(1)
    for (const [, options] of probe.createTerminal.mock.calls) {
      expect(options?.workerRetryCheckout).toEqual({ worktreeId, instanceId: originalInstance })
    }
    expect(probe.foreground).toHaveBeenCalledTimes(1)
    expect(probe.send.mock.calls).toEqual([['paste'], ['submit']])
  })

  it('refuses a replacement while the Setup runner is being resolved', async () => {
    const probe = rig()
    close = probe.close
    probe.timings.setupPreparation = async () => {
      probe.replace()
    }
    await expect(probe.start()).resolves.toMatchObject({
      state: 'failed',
      lastError: expect.stringMatching(/replaced/)
    })
    expect(probe.setupTerminal).not.toHaveBeenCalled()
    expect(probe.provider).not.toHaveBeenCalled()
  })

  it('refuses a replacement during the foreground read and keeps later retries bound', async () => {
    const probe = rig({ setupSucceeded: true })
    close = probe.close
    probe.foreground.mockImplementationOnce(async () => {
      probe.replace()
      return 'agent'
    })
    const failed = await probe.start(false)
    expect(failed).toMatchObject({
      state: 'failed',
      failedStage: 'dispatch_input',
      lastError: expect.stringMatching(/replaced/)
    })
    expect(probe.setupTerminal).not.toHaveBeenCalled()
    expect(probe.provider).toHaveBeenCalledTimes(1)
    expect(probe.send).not.toHaveBeenCalled()
    if (!isStartReceipt(failed)) {
      throw new Error('Expected a worker failure receipt')
    }
    await expect(probe.retry(false, failed.dispatchId)).rejects.toThrow(/replaced/)
    expect(probe.provider).toHaveBeenCalledTimes(1)
  })

  it('leaves a previously successful legacy retry without instance evidence on its ordinary path', async () => {
    const probe = rig({ setupSucceeded: true, legacy: true })
    close = probe.close
    await expect(probe.start(false)).resolves.toMatchObject({ state: 'ready' })
    expect(probe.setupTerminal).not.toHaveBeenCalled()
    expect(probe.provider).toHaveBeenCalledTimes(1)
  })
})
