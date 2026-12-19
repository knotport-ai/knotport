import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import { recordAgentTokenUsage } from '../../../../orchestration/db/token-usage/dispatch-token-usage-store'

const WORKER_SESSION = '55555555-5555-4555-8555-555555555555'
const WORKER_HANDLE = 'term_usage_worker'
const WORKER_PANE = 'tab_usage:dddddddd-dddd-4ddd-8ddd-dddddddddddd'

describe('Dispatch token usage on show results', () => {
  const harness = createOrchestrationRpcHarness()
  afterEach(() => {
    vi.restoreAllMocks()
    harness.cleanup()
  })

  function startWorker(state: ReturnType<typeof harness.setup>) {
    const task = state.db.createTask({ spec: 'Count tokens' })
    const { dispatch } = state.db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'claude' }
    })
    state.db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: WORKER_HANDLE,
      paneKey: WORKER_PANE,
      processIncarnation: `runtime_test:${WORKER_HANDLE}:1`,
      worktreeId: 'repo_1::/tmp/wt',
      effects: [],
      setupState: 'not_applicable'
    })
    state.db.markWorkerDispatchReady(dispatch.id)
    state.db.db
      .prepare('UPDATE dispatch_contexts SET assignee_knotport_session_id = ? WHERE id = ?')
      .run(WORKER_SESSION, dispatch.id)
    return { task, dispatch }
  }

  function recordTurn(state: ReturnType<typeof harness.setup>, output: number, id: string) {
    recordAgentTokenUsage(state.db, {
      knotportSessionId: WORKER_SESSION,
      sessionKey: WORKER_SESSION,
      source: 'claude-structured',
      mode: 'delta',
      counts: {
        input_tokens: 10,
        output_tokens: output,
        cached_input_tokens: 1000,
        cache_write_input_tokens: 200
      },
      reportId: id
    })
  }

  it('reports null before any usage, then the accumulated multi-turn totals', async () => {
    const state = harness.setup()
    const { task, dispatch } = startWorker(state)

    await expect(
      harness.call('orchestration.workerShow', { dispatch: dispatch.id }, state.ctx)
    ).resolves.toMatchObject({ usage: null })
    await expect(
      harness.call('orchestration.dispatchShow', { task: task.id }, state.ctx)
    ).resolves.toMatchObject({ dispatch: { id: dispatch.id }, usage: null })

    recordTurn(state, 100, 'turn-1')
    recordTurn(state, 250, 'turn-2')

    const expected = {
      dispatch_id: dispatch.id,
      input_tokens: 20,
      output_tokens: 350,
      cached_input_tokens: 2000,
      cache_write_input_tokens: 400,
      reports: 2,
      sources: ['claude-structured'],
      unreported_fields: [],
      sessions: [{ session_key: WORKER_SESSION, source: 'claude-structured', reports: 2 }]
    }
    await expect(
      harness.call('orchestration.workerShow', { dispatch: dispatch.id }, state.ctx)
    ).resolves.toMatchObject({ usage: expected })
    await expect(
      harness.call('orchestration.dispatchShow', { task: task.id }, state.ctx)
    ).resolves.toMatchObject({ usage: expected })
  })
})
