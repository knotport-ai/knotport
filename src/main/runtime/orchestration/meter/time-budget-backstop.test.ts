import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../../rpc/methods/orchestration/rpc-test-harness'
import {
  BUDGET_REACHED_MAIL_BODY,
  BUDGET_REACHED_MAIL_SUBJECT,
  createTimeBudgetBackstop
} from './time-budget-backstop'

const harness = createOrchestrationRpcHarness()

afterEach(() => {
  harness.cleanup()
  vi.restoreAllMocks()
})

describe('createTimeBudgetBackstop', () => {
  it('mails at 100% of timeBudgetMs and triggers worker-stop after the grace window', async () => {
    const { runtime, db, activeRunId } = harness.setup()
    const started = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      startOptions: {},
      taskSpec: 'Budgeted work',
      taskRunId: activeRunId,
      timeBudgetMs: 60_000
    })
    const dispatchId = started.dispatch.id
    const createdAt = Date.parse(`${started.dispatch.created_at.replace(' ', 'T')}Z`)

    const stopWorker = vi.fn(async () => ({ state: 'stopped' }))
    const backstop = createTimeBudgetBackstop(runtime, {
      graceMs: 30_000,
      callbacks: { stopWorker }
    })

    // Before 100% of budget: no mail, no stop.
    expect(await backstop.evaluate(dispatchId, createdAt + 59_000)).toEqual({
      action: 'within_budget',
      dispatchId,
      elapsedMs: 59_000,
      timeBudgetMs: 60_000
    })
    expect(stopWorker).not.toHaveBeenCalled()

    // At 100% of budget: mails "budget reached, report now" to worker's dispatch mailbox.
    const mailed = await backstop.evaluate(dispatchId, createdAt + 60_000)
    expect(mailed).toEqual({
      action: 'mailed',
      dispatchId,
      reason: 'time_budget',
      graceDeadlineAt: createdAt + 90_000
    })
    const unread = db.getUnreadMessages(`dispatch:${dispatchId}`)
    expect(unread).toHaveLength(1)
    expect(unread[0]).toMatchObject({
      subject: BUDGET_REACHED_MAIL_SUBJECT,
      body: BUDGET_REACHED_MAIL_BODY,
      priority: 'urgent'
    })
    expect(stopWorker).not.toHaveBeenCalled()

    // Inside grace window: pending, no duplicate mail and no stop yet.
    expect(await backstop.evaluate(dispatchId, createdAt + 80_000)).toEqual({
      action: 'grace_pending',
      dispatchId,
      remainingGraceMs: 10_000
    })
    expect(db.getUnreadMessages(`dispatch:${dispatchId}`)).toHaveLength(1)
    expect(stopWorker).not.toHaveBeenCalled()

    // After grace expires: invokes existing worker-stop path.
    const stopped = await backstop.evaluate(dispatchId, createdAt + 90_000)
    expect(stopped).toMatchObject({ action: 'stopped', dispatchId })
    expect(stopWorker).toHaveBeenCalledTimes(1)
    expect(stopWorker).toHaveBeenCalledWith(dispatchId)
  })

  it('skips worker-stop if the worker settles during the grace window', async () => {
    const { runtime, db, activeRunId } = harness.setup()
    const started = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      startOptions: {},
      taskSpec: 'Finishes during grace',
      taskRunId: activeRunId,
      timeBudgetMs: 60_000
    })
    const dispatchId = started.dispatch.id
    const createdAt = Date.parse(`${started.dispatch.created_at.replace(' ', 'T')}Z`)

    const stopWorker = vi.fn(async () => ({ state: 'stopped' }))
    const backstop = createTimeBudgetBackstop(runtime, {
      graceMs: 30_000,
      callbacks: { stopWorker }
    })

    await backstop.evaluate(dispatchId, createdAt + 60_000)
    db.completeDispatch(dispatchId)

    expect(await backstop.evaluate(dispatchId, createdAt + 95_000)).toEqual({
      action: 'already_settled',
      dispatchId
    })
    expect(stopWorker).not.toHaveBeenCalled()
  })

  it('treats token budget as a soft backstop (mails once, never hard-stops)', async () => {
    const { runtime, db, activeRunId } = harness.setup()
    const started = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      startOptions: {},
      taskSpec: 'Token budgeted work',
      taskRunId: activeRunId,
      tokenBudget: 10_000
    })
    const dispatchId = started.dispatch.id
    db.db
      .prepare(
        `INSERT INTO dispatch_token_usage (
           dispatch_id, session_key, source, input_tokens, output_tokens,
           cached_input_tokens, cache_write_input_tokens, reports, updated_at
         ) VALUES (?, 's1', 'claude-structured', 8000, 3000, 0, 0, 2, datetime('now'))`
      )
      .run(dispatchId)

    const stopWorker = vi.fn(async () => ({ state: 'stopped' }))
    const backstop = createTimeBudgetBackstop(runtime, {
      graceMs: 1_000,
      callbacks: { stopWorker }
    })

    expect(await backstop.evaluate(dispatchId)).toEqual({
      action: 'mailed',
      dispatchId,
      reason: 'token_budget',
      graceDeadlineAt: null
    })
    expect(await backstop.evaluate(dispatchId, Date.now() + 10_000)).toEqual({
      action: 'unbounded',
      dispatchId
    })
    expect(stopWorker).not.toHaveBeenCalled()
  })
})
