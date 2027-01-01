// What a bot's start leaves for its owner, seen through real starts. The card about a bot's first worker is
// owed by one that surely gave a worker its task: a start that waits for a free slot says nothing until it is
// handed over or fails. The turn that asked for a worker is kept with it, and never decides whether it starts.
import { expect, it, onTestFinished, vi } from 'vitest'
import {
  isKnotportSessionId,
  formatKnotportSessionAddress
} from '../../../../../../../shared/agent-session/identity/knotport-session-address'
import { runningTurnItemId } from '../../../../../../bots/bot-running-turn'
import { workerRequestOf } from '../../../../../orchestration/db/bot-requests/owner-worker-reports'
import { workerAgentPool } from '../../../../../orchestration/workers/agent-slots/worker-agent-slots-runtime'
import type { RpcContext } from '../../../../core'
import { eraseRpcMethods, isStreamingMethod } from '../../../../core'
import { ORCHESTRATION_METHODS } from '../../orchestration'
import { createWorkerReleaseFixture, isStartReceipt } from '../release/worker-release.test-fixture'

const HOME = '7d3c1e52-9a4b-4f0e-8c21-5b6a7f8e9d01'

vi.mock('../../../bots-items-caller', () => ({
  itemsAccess: () => ({ kind: 'everyone' }),
  itemsWriter: (sessionId: string) => ({
    bot: { id: 'pilot' },
    sessionId,
    source: { kind: 'home' },
    actsForAccounts: null
  })
}))

vi.mock('../../../../../../bots/bot-running-turn', () => ({
  runningTurnItemId: vi.fn((): string | null => null)
}))

function homeChat() {
  if (!isKnotportSessionId(HOME)) {
    throw new Error('fixture needs a Knotport session id')
  }
  const { db, runtime } = createWorkerReleaseFixture()
  onTestFinished(() => {
    vi.mocked(runningTurnItemId).mockReset().mockReturnValue(null)
    db.close()
  })
  const settings: { botWorkersIntro?: string } = {}
  const store = {
    getSettings: () => settings,
    updateSettings: (updates: typeof settings) => Object.assign(settings, updates),
    getRepos: () => []
  }
  vi.spyOn(runtime, 'requireStore').mockReturnValue(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a start reads only these members of the store.
    store as unknown as ReturnType<typeof runtime.requireStore>
  )
  const caller: NonNullable<RpcContext['orchestrationCaller']> = {
    address: formatKnotportSessionAddress(HOME),
    terminalHandle: null,
    paneKey: null,
    knotportSessionId: HOME,
    sessionId: HOME,
    workspaceId: 'repo::worktree'
  }
  const runId = db.createRun({
    objective: 'Paper check',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorKnotportSessionId: HOME
  }).id
  const method = eraseRpcMethods(ORCHESTRATION_METHODS).find(
    ({ name }) => name === 'orchestration.workerStart'
  )
  if (!method || isStreamingMethod(method)) {
    throw new Error('worker start is missing')
  }
  const start = async (extra: { task?: string; retryOf?: string } = {}): Promise<unknown> => {
    const task = { task: db.createTask({ spec: 'Check it', runId }).id }
    return method.handler(
      method.params?.parse({
        ...task,
        from: caller.address,
        agent: 'codex',
        worktree: 'id:repo::worktree',
        ...extra
      }),
      { runtime, orchestrationCaller: caller }
    )
  }
  /** Every slot for this agent is taken; returns what frees one. */
  const fillSlots = async (): Promise<() => void> => {
    const { slots, governor } = workerAgentPool(runtime)
    const busy: string[] = []
    for (let at = 0; at < Math.min(3, governor.effectiveLimit); at++) {
      const { dispatch } = db.createStartingWorkerDispatch({
        taskSpec: 'Existing worker',
        taskRunId: runId,
        creator: { kind: 'system' },
        maxDepth: 5,
        startOptions: { agent: 'codex' }
      })
      await slots.wait('codex', dispatch.id, new AbortController().signal)
      busy.push(dispatch.id)
    }
    return () => void db.failWorkerStart(busy[0], 'test', 'release')
  }
  return { db, runId, runtime, settings, start, fillSlots }
}

function dispatchOf(receipt: unknown): string {
  if (!isStartReceipt(receipt)) {
    throw new Error('worker start returned no receipt')
  }
  return receipt.dispatchId
}

it('is owed by the first start that succeeds, not by one that failed before it', async () => {
  const { runtime, settings, start } = homeChat()
  vi.mocked(runtime.createTerminal).mockRejectedValueOnce(new Error('no terminal'))
  const failed = await start()
  expect(failed).toMatchObject({ state: 'failed' })
  expect(settings).toEqual({})
  await expect(start()).resolves.toMatchObject({ state: 'ready' })
  expect(settings).toEqual({ botWorkersIntro: 'due' })
})

it('is owed by a retry that succeeds', async () => {
  const { db, runId, runtime, settings, start } = homeChat()
  vi.mocked(runtime.createTerminal).mockRejectedValueOnce(new Error('no terminal'))
  const task = db.createTask({ spec: 'Check it', runId }).id
  const retryOf = dispatchOf(await start({ task }))
  expect(settings).toEqual({})
  await expect(start({ task, retryOf })).resolves.toMatchObject({ state: 'ready' })
  expect(settings).toEqual({ botWorkersIntro: 'due' })
})

it('waits for a queued start to be handed over', async () => {
  const { runtime, settings, start, fillSlots } = homeChat()
  const free = await fillSlots()
  await expect(start()).resolves.toMatchObject({ state: 'starting', stage: 'queued_for_agent' })
  expect(settings).toEqual({})
  free()
  await vi.waitFor(() => expect(settings).toEqual({ botWorkersIntro: 'due' }))
  expect(runtime.sendTerminalAgentPrompt).toHaveBeenCalledOnce()
})

it('is not owed by a queued start that fails', async () => {
  const { db, runtime, settings, start, fillSlots } = homeChat()
  const free = await fillSlots()
  vi.mocked(runtime.createTerminal).mockRejectedValueOnce(new Error('no terminal'))
  const queued = dispatchOf(await start())
  free()
  await vi.waitFor(() => expect(db.getWorkerDispatch(queued)).toMatchObject({ state: 'failed' }))
  expect(settings).toEqual({})
})

it('is owed once by two starts at the same time, one of which fails', async () => {
  const { runtime, settings, start } = homeChat()
  vi.mocked(runtime.createTerminal).mockRejectedValueOnce(new Error('no terminal'))
  const states = await Promise.all([start(), start()])
  expect(states).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ state: 'failed' }),
      expect.objectContaining({ state: 'ready' })
    ])
  )
  expect(settings).toEqual({ botWorkersIntro: 'due' })
})

it("keeps the turn of a bot's chat that asked for a worker", async () => {
  const { db, runtime, start } = homeChat()
  vi.spyOn(runtime.botSessions, 'ownerOnlyChat').mockReturnValue(true)
  vi.mocked(runningTurnItemId).mockReturnValue('turn-1')
  const one = dispatchOf(await start())
  const two = dispatchOf(await start())
  expect(workerRequestOf(db, one)).toEqual({ turnItemId: 'turn-1', dispatchIds: [one, two] })
})

it('keeps none for any other chat', async () => {
  const { db, runtime, start } = homeChat()
  vi.spyOn(runtime.botSessions, 'ownerOnlyChat').mockReturnValue(false)
  vi.mocked(runningTurnItemId).mockReturnValue('turn-1')
  const worker = dispatchOf(await start())
  expect(workerRequestOf(db, worker)).toBeNull()
})

it('starts a worker whose turn cannot be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { db, runtime, start } = homeChat()
  vi.spyOn(runtime.botSessions, 'ownerOnlyChat').mockReturnValue(true)
  vi.mocked(runningTurnItemId).mockImplementation(() => {
    throw new Error('host is closing')
  })
  const started = await start()
  expect(started).toMatchObject({ state: 'ready' })
  expect(workerRequestOf(db, dispatchOf(started))).toBeNull()
})
