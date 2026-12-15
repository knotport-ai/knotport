import { afterEach, expect, it, vi } from 'vitest'
import '../../../../../orchestration/db/contract-constants'
import '../../../../../orchestration/db/messages/mailbox-routing-page'
import '../../../../../orchestration/db/dispatch-row-writer'
import '../../../../../orchestration/db/attempt-outcome-projection'
import { WORKSPACE_NAMING_DATA_ERROR } from './legacy-workspace-naming-error'
import { isStartReceipt } from '../release/worker-release.test-fixture'
import { createRetryStartFixture } from './worker-retry-start.test-fixture'

let activeDb: ReturnType<typeof createRetryStartFixture>['db'] | null = null

afterEach(() => {
  activeDb?.close()
  activeDb = null
  vi.restoreAllMocks()
})

it('clears a failed workspace naming start and retries the same task in one new workspace', async () => {
  const { db, runtime, activeRunId, callStart, nextWorkerHandle } = createRetryStartFixture()
  activeDb = db
  vi.spyOn(runtime, 'showRepo').mockResolvedValue(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: setup only reads repo hook metadata.
    { id: 'repo' } as never
  )
  const createWorktree = vi
    .spyOn(runtime, 'createManagedWorktree')
    .mockRejectedValueOnce(
      new Error(
        "Cannot find module 'emojibase-data/en/shortcodes/emojibase.json'\nRequire stack:\n- /private/test/Knotport Review.app/Contents/Resources/app.asar/out/main/chunks/main-startup.js"
      )
    )
    .mockImplementation(async (options) => {
      const terminal = { handle: nextWorkerHandle(), worktreeId: 'repo::new-wt', title: 'worker' }
      options.onStartupTerminalCreated?.(terminal)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: placement reads the worktree identity and startup terminal.
      return {
        worktree: { id: terminal.worktreeId, repoId: 'repo', displayName: 'New workspace' },
        startupTerminal: terminal
      } as never
    })
  vi.spyOn(runtime, 'listTerminals').mockResolvedValue({
    terminals: [],
    totalCount: 0,
    truncated: false
  })
  const task = db.createTask({ spec: 'Start in a new workspace', runId: activeRunId })
  const first = await callStart({
    task: task.id,
    from: 'term_coord',
    agent: 'codex',
    worktree: 'new-top-level',
    repo: 'repo',
    name: 'new-wt',
    baseBranch: 'main',
    displayName: 'New workspace',
    setup: 'skip'
  })
  if (!isStartReceipt(first)) {
    throw new Error('expected failed worker start receipt')
  }
  expect(first).toMatchObject({
    state: 'failed',
    failedStage: 'worktree_create',
    blockedReason: 'workspace_naming_data_unavailable',
    lastError: WORKSPACE_NAMING_DATA_ERROR,
    effects: [],
    residualResources: []
  })
  expect(db.getTask(task.id)?.status).toBe('failed')
  expect(db.getDispatchContextById(first.dispatchId)?.status).toBe('failed')
  expect(db.getWorkerDispatch(first.dispatchId)?.last_error).toBe(WORKSPACE_NAMING_DATA_ERROR)

  const retry = { task: task.id, from: 'term_coord', retryOf: first.dispatchId }
  const started = await callStart(retry)
  expect(started).toMatchObject({ state: 'ready', taskId: task.id })
  expect(createWorktree).toHaveBeenLastCalledWith(
    expect.objectContaining({
      repoSelector: 'repo',
      name: 'new-wt',
      baseBranch: 'main',
      displayName: 'New workspace',
      setupDecision: 'skip'
    })
  )
  await expect(callStart(retry)).rejects.toThrow()
  expect(createWorktree).toHaveBeenCalledTimes(2)
})
