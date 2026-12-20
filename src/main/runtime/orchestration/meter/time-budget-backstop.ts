// Time-budget and token-budget backstop for active Dispatches.
// At 100% of a Dispatch's timeBudgetMs, mails "budget reached, report now" to the worker and, after
// a grace window, triggers the existing worker-stop path if the worker has not settled. Grants no
// authority and bypasses no approvals. Token budgets are a soft backstop (warning mail only).

import type { KnotportRuntimeService } from '../../knotport-runtime'
import { stopWorkerAndHelpers } from '../../rpc/methods/orchestration/worker/worker-stop'
import type { DispatchContextRow } from '../db/orchestration-records'
import { readDispatchTokenUsage } from '../db/token-usage/dispatch-token-usage-read'
import { exposeUtcTimestamp } from '../db/utc-timestamp'

export const BUDGET_REACHED_MAIL_SUBJECT = 'Budget reached'
export const BUDGET_REACHED_MAIL_BODY = 'budget reached, report now'
export const DEFAULT_TIME_BUDGET_GRACE_MS = 60_000

const ACTIVE_DISPATCH_STATUSES = new Set(['pending', 'dispatched'])

export type BudgetBackstopAction =
  | { action: 'inactive'; dispatchId: string }
  | { action: 'unbounded'; dispatchId: string }
  | { action: 'within_budget'; dispatchId: string; elapsedMs: number; timeBudgetMs: number }
  | {
      action: 'mailed'
      dispatchId: string
      reason: 'time_budget' | 'token_budget'
      graceDeadlineAt: number | null
    }
  | { action: 'grace_pending'; dispatchId: string; remainingGraceMs: number }
  | { action: 'stopped'; dispatchId: string; elapsedMs: number; timeBudgetMs: number }
  | { action: 'already_settled'; dispatchId: string }

export type TimeBudgetBackstopCallbacks = {
  /** Sends the budget-reached mail to the worker's dispatch mailbox. */
  sendBudgetMail: (dispatch: DispatchContextRow, body: string) => void | Promise<void>
  /** Triggers the existing worker-stop path after the grace window expires. */
  stopWorker: (dispatchId: string) => Promise<unknown>
}

export type TimeBudgetBackstopOptions = {
  graceMs?: number
  clock?: () => number
  callbacks?: Partial<TimeBudgetBackstopCallbacks>
}

export type TimeBudgetBackstopController = {
  evaluate: (dispatchId: string, now?: number) => Promise<BudgetBackstopAction>
  forget: (dispatchId: string) => void
}

function createdAtMs(createdAt: string): number | null {
  const parsed = Date.parse(exposeUtcTimestamp(createdAt) ?? createdAt)
  return Number.isFinite(parsed) ? parsed : null
}

function defaultSendBudgetMail(
  runtime: Pick<KnotportRuntimeService, 'getOrchestrationDb' | 'notifyMessageArrived'>,
  dispatch: DispatchContextRow,
  body: string
): void {
  const db = runtime.getOrchestrationDb()
  const mailbox = `dispatch:${dispatch.id}`
  db.insertMessage({
    from: 'knotport',
    to: mailbox,
    subject: BUDGET_REACHED_MAIL_SUBJECT,
    body,
    type: 'status',
    priority: 'urgent',
    runId: dispatch.run_id
  })
  runtime.notifyMessageArrived(mailbox, 'status')
}

export function createTimeBudgetBackstop(
  runtime: KnotportRuntimeService,
  options: TimeBudgetBackstopOptions = {}
): TimeBudgetBackstopController {
  const graceMs = Math.max(0, options.graceMs ?? DEFAULT_TIME_BUDGET_GRACE_MS)
  const clock = options.clock ?? Date.now
  const sendBudgetMail: TimeBudgetBackstopCallbacks['sendBudgetMail'] =
    options.callbacks?.sendBudgetMail ??
    ((dispatch, body) => defaultSendBudgetMail(runtime, dispatch, body))
  const stopWorker: TimeBudgetBackstopCallbacks['stopWorker'] =
    options.callbacks?.stopWorker ??
    ((dispatchId) => stopWorkerAndHelpers(runtime, dispatchId, undefined))

  const timeWarnedAt = new Map<string, number>()
  const tokenWarned = new Set<string>()
  const stopped = new Set<string>()

  return {
    forget: (dispatchId) => {
      timeWarnedAt.delete(dispatchId)
      tokenWarned.delete(dispatchId)
      stopped.delete(dispatchId)
    },
    evaluate: async (dispatchId, now = clock()): Promise<BudgetBackstopAction> => {
      const db = runtime.getOrchestrationDb()
      const dispatch = db.getDispatchContextById(dispatchId)
      if (!dispatch || !ACTIVE_DISPATCH_STATUSES.has(dispatch.status)) {
        const hadWarning = timeWarnedAt.has(dispatchId)
        timeWarnedAt.delete(dispatchId)
        tokenWarned.delete(dispatchId)
        stopped.delete(dispatchId)
        return { action: hadWarning ? 'already_settled' : 'inactive', dispatchId }
      }

      const timeBudgetMs = dispatch.time_budget_ms
      if (typeof timeBudgetMs === 'number' && Number.isFinite(timeBudgetMs) && timeBudgetMs > 0) {
        const startedAt = createdAtMs(dispatch.created_at)
        const elapsedMs = startedAt === null ? 0 : Math.max(0, now - startedAt)
        const warnedAt = timeWarnedAt.get(dispatchId)
        if (warnedAt !== undefined) {
          const graceDeadlineAt = warnedAt + graceMs
          if (now < graceDeadlineAt) {
            return {
              action: 'grace_pending',
              dispatchId,
              remainingGraceMs: graceDeadlineAt - now
            }
          }
          if (!stopped.has(dispatchId)) {
            stopped.add(dispatchId)
            await stopWorker(dispatchId)
          }
          return { action: 'stopped', dispatchId, elapsedMs, timeBudgetMs }
        }
        if (elapsedMs >= timeBudgetMs) {
          timeWarnedAt.set(dispatchId, now)
          await sendBudgetMail(dispatch, BUDGET_REACHED_MAIL_BODY)
          return {
            action: 'mailed',
            dispatchId,
            reason: 'time_budget',
            graceDeadlineAt: now + graceMs
          }
        }
        return { action: 'within_budget', dispatchId, elapsedMs, timeBudgetMs }
      }

      // Soft backstop for token budget: warning mail only, never a hard stop.
      const tokenBudget = dispatch.token_budget
      if (
        typeof tokenBudget === 'number' &&
        Number.isFinite(tokenBudget) &&
        tokenBudget > 0 &&
        !tokenWarned.has(dispatchId)
      ) {
        const usage = readDispatchTokenUsage(db, dispatchId)
        const spent = usage
          ? usage.input_tokens +
            usage.output_tokens +
            usage.cached_input_tokens +
            usage.cache_write_input_tokens
          : 0
        if (spent >= tokenBudget) {
          tokenWarned.add(dispatchId)
          await sendBudgetMail(dispatch, BUDGET_REACHED_MAIL_BODY)
          return {
            action: 'mailed',
            dispatchId,
            reason: 'token_budget',
            graceDeadlineAt: null
          }
        }
      }

      return { action: 'unbounded', dispatchId }
    }
  }
}
