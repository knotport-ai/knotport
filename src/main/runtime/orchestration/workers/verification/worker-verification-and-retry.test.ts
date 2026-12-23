import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BotItemsStore } from '../../../../bots/bot-items-store'
import type { BotItemBotActor } from '../../../../bots/bot-items-input'
import { botItemExplicitIntentOf } from '../../../../../shared/bots/bot-item-owner-action'
import { OrchestrationDb } from '../../db/orchestration-db'
import { assertMergeReadyVerdict } from '../../db/dispatch-context/dispatch-completion'
import { RETRY_LIMIT_REACHED_CODE } from '../../db/tasks/task-start-claim'
import {
  collectTaskFailureSummaries,
  escalateRetryLimitToLinkedItem,
  RETRY_LIMIT_DECISION_OPTIONS,
  taskOriginRef
} from './verification-retry-escalation'

const openDbs: OrchestrationDb[] = []
const openStores: BotItemsStore[] = []
const tempDirs: string[] = []

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    db.close()
  }
  for (const store of openStores.splice(0)) {
    store.dispose()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function newDb(): OrchestrationDb {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)
  return db
}

function newItemsStore(): BotItemsStore {
  const dir = mkdtempSync(path.join(tmpdir(), 'knotport-verify-retry-items-'))
  tempDirs.push(dir)
  const store = BotItemsStore.open(path.join(dir, 'bot-items.sqlite'))
  openStores.push(store)
  return store
}

const VALID_VERDICT = {
  verdictPath: '/var/tmp/verdicts/task-1/verdict.json',
  verifierSha: 'a'.repeat(40),
  pass: true,
  taskId: 'task_1',
  baseRef: 'origin/main'
}

const START = { creator: { kind: 'system' as const }, maxDepth: 4, startOptions: {} }

function createRun(db: OrchestrationDb, objective: string) {
  return db.createRun({ objective, coordinatorHandle: 'term_coord', coordinatorPaneKey: null })
}

describe('worker verification contract', () => {
  it('rejects merge_ready without a persisted passing end-state verdict in settlement and completion', () => {
    const db = newDb()
    const run = createRun(db, 'Verify merge_ready')
    const task = db.createTask({ spec: 'Implement fix', runId: run.id })
    const dispatch = db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'term_w1',
      creator: { kind: 'terminal', handle: 'term_coord' },
      maxDepth: 4
    })

    // Missing verdict
    expect(
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: dispatch.id,
        outcome: 'succeeded',
        result: 'done',
        mergeReady: true
      })
    ).toMatchObject({ action: 'rejected', code: 'unverified_merge_ready' })

    // Failing verdict
    expect(
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: dispatch.id,
        outcome: 'succeeded',
        result: 'done',
        mergeReady: true,
        verdict: { ...VALID_VERDICT, pass: false }
      })
    ).toMatchObject({ action: 'rejected', code: 'unverified_merge_ready' })

    // Unpersisted verdict (verdictPath: null)
    expect(
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: dispatch.id,
        outcome: 'succeeded',
        result: 'done',
        mergeReady: true,
        verdict: { ...VALID_VERDICT, verdictPath: null }
      })
    ).toMatchObject({ action: 'rejected', code: 'unverified_merge_ready' })

    // completeDispatch also refuses unverified merge_ready
    expect(() =>
      db.completeDispatch(dispatch.id, {
        mergeReady: true,
        verdict: { ...VALID_VERDICT, verdictPath: null }
      })
    ).toThrow(/persisted passing end-state verdict/)

    expect(() => assertMergeReadyVerdict({ ...VALID_VERDICT, pass: false })).toThrow(
      /persisted passing end-state verdict/
    )

    // Persisted passing verdict succeeds
    const settled = db.settleWorkerReport({
      taskId: task.id,
      dispatchId: dispatch.id,
      outcome: 'succeeded',
      result: 'done',
      mergeReady: true,
      verification: {
        method: 'end-state',
        evidence: VALID_VERDICT.verdictPath,
        verdictPath: VALID_VERDICT.verdictPath
      },
      verdict: VALID_VERDICT
    })
    expect(settled).toMatchObject({
      action: 'settled',
      outcome: 'succeeded',
      verification: {
        method: 'end-state',
        verdictPath: VALID_VERDICT.verdictPath,
        verified: true
      }
    })
  })

  it('requires check verification to name commands and exit codes, and records none as unverified', () => {
    const db = newDb()
    const run = createRun(db, 'Verify methods')
    const task1 = db.createTask({ spec: 'Task check', runId: run.id })
    const d1 = db.createDispatchContext({
      taskId: task1.id,
      assigneeHandle: 'term_w1',
      creator: { kind: 'terminal', handle: 'term_coord' },
      maxDepth: 4
    })

    expect(
      db.settleWorkerReport({
        taskId: task1.id,
        dispatchId: d1.id,
        outcome: 'succeeded',
        result: 'ok',
        verification: { method: 'check', evidence: 'looks good' }
      })
    ).toMatchObject({ action: 'rejected', code: 'invalid_verification' })

    expect(
      db.settleWorkerReport({
        taskId: task1.id,
        dispatchId: d1.id,
        outcome: 'succeeded',
        result: 'ok',
        verification: { method: 'check', evidence: 'pnpm test exit 0; pnpm tc:node exit 0' }
      })
    ).toMatchObject({
      action: 'settled',
      outcome: 'succeeded',
      verification: {
        method: 'check',
        evidence: 'pnpm test exit 0; pnpm tc:node exit 0',
        verified: true
      }
    })

    const task2 = db.createTask({ spec: 'Task none', runId: run.id })
    const d2 = db.createDispatchContext({
      taskId: task2.id,
      assigneeHandle: 'term_w2',
      creator: { kind: 'terminal', handle: 'term_coord' },
      maxDepth: 4
    })
    const unverified = db.settleWorkerReport({
      taskId: task2.id,
      dispatchId: d2.id,
      outcome: 'succeeded',
      result: 'ok',
      verification: { method: 'none', evidence: 'documentation note only', verdictPath: null }
    })
    expect(unverified).toMatchObject({
      action: 'settled',
      outcome: 'succeeded',
      verification: {
        method: 'none',
        evidence: 'documentation note only',
        verdictPath: null,
        verified: false
      }
    })
  })
})

describe('bounded verification retries and needs-you escalation', () => {
  it('allows 2 retries, transitions linked item to needs-you decision with summaries, and refuses 3rd retry unless forced', async () => {
    const db = newDb()
    const store = newItemsStore()
    const actor: BotItemBotActor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' }
    const { uid: itemUid } = store.add(
      {
        title: 'Fix retryable check',
        ownerBotId: 'bot-1',
        chatId: 'chat-1',
        source: { kind: 'home', title: null },
        status: 'working',
        doneMeans: 'pnpm test passes',
        links: []
      },
      actor
    )
    const originRef = `bot-item:${itemUid}`

    const run = createRun(db, 'Bounded retries')
    const first = db.createStartingWorkerDispatch({
      ...START,
      taskSpec: 'Fix flaky check',
      taskDoneMeans: 'pnpm test exit 0',
      taskChecks: ['pnpm test'],
      taskRunId: run.id,
      originRef,
      harnessProfile: 'frontier-native'
    })
    expect(first.task.attempts).toBe(0)

    const settleFailure = (dispatchId: string, failure: string) => {
      db.settleWorkerReport({
        taskId: first.task.id,
        dispatchId,
        outcome: 'failed',
        result: failure,
        verification: { method: 'check', evidence: `${failure} exit 1` }
      })
    }

    settleFailure(first.dispatch.id, 'Attempt 0: test_alpha failed')

    // Retries 1 and 2 succeed and increment attempts to 1 and 2.
    let priorId = first.dispatch.id
    for (let attempt = 1; attempt <= 2; attempt++) {
      const retry = db.createStartingWorkerDispatch({
        ...START,
        taskId: first.task.id,
        retryOf: priorId
      })
      expect(retry.task.attempts).toBe(attempt)
      settleFailure(retry.dispatch.id, `Retry ${attempt}: check_suite_${attempt} failed`)
      priorId = retry.dispatch.id
    }

    // 3rd --retry-of is refused with retry_limit_reached.
    let caught: unknown
    try {
      db.createStartingWorkerDispatch({
        ...START,
        taskId: first.task.id,
        retryOf: priorId
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ code: RETRY_LIMIT_REACHED_CODE })

    // Escalation helper transitions linked item to needs_you --intent decision with failure summaries.
    const summaries = collectTaskFailureSummaries(db, first.task.id)
    expect(summaries).toHaveLength(3)
    const remote = {
      get: async (uid: string) => store.get(uid),
      set: async (...args: Parameters<BotItemsStore['set']>) => store.set(...args)
    }
    expect(taskOriginRef(db, first.task.id)).toBe(originRef)
    const limit = {
      originRef,
      taskId: first.task.id,
      attempts: 2,
      maxRetries: 2,
      failureSummaries: summaries,
      store: remote,
      actor
    }
    // Another bot's failed worker never moves this bot's item.
    expect(
      await escalateRetryLimitToLinkedItem({
        ...limit,
        actor: { kind: 'bot', botId: 'bot-2', chatId: 'chat-2' }
      })
    ).toEqual({ escalated: false, reason: 'not_owner' })
    const escalation = await escalateRetryLimitToLinkedItem(limit)
    expect(escalation).toMatchObject({ escalated: true, itemUid })
    const updatedItem = store.get(itemUid)
    expect(updatedItem?.status).toBe('needs_you')
    const questionData = store.viewRows([itemUid]).questions[itemUid]?.data
    expect(botItemExplicitIntentOf(questionData ?? {})).toBe('decision')
    expect(store.chatActivityItems(actor.botId, 4)[0]?.ownerActionIntent).toBe('decision')
    const events = store.events(itemUid, 0, 50)
    const commentEvent = events.findLast((event) => event.kind === 'commented')
    expect(String(commentEvent?.data?.text ?? '')).toContain('Retry 1: check_suite_1 failed')
    expect(String(commentEvent?.data?.text ?? '')).toContain('Retry 2: check_suite_2 failed')
    // Refused again before the owner answers: the question already waiting stands.
    expect(await escalateRetryLimitToLinkedItem(limit)).toEqual({
      escalated: false,
      reason: 'already_asked'
    })
    expect(JSON.stringify(commentEvent?.data ?? {})).toContain(RETRY_LIMIT_DECISION_OPTIONS[0])

    // Explicit --force-retry --reason overrides the bound and increments attempts to 3.
    const forced = db.createStartingWorkerDispatch({
      ...START,
      taskId: first.task.id,
      retryOf: priorId,
      forceRetry: true,
      forceRetryReason: 'Owner selected retry with a different approach'
    })
    expect(forced.task.attempts).toBe(3)
  })
})
