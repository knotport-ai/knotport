// Moves a Task's linked bot item to `needs_you` with `intent: 'decision'` once verification retries
// reach their bound, carrying the failure summaries and explicit decision options.

import type { BotItemBotActor } from '../../../../bots/bot-items-input'
import type { BotItemsStore } from '../../../../bots/bot-items-store'
import { isOpenBotItemStatus } from '../../../../../shared/bots/bot-items'
import type { OrchestrationDb } from '../../db/orchestration-db'

const BOT_ITEM_ORIGIN_PREFIX = 'bot-item:'

export const RETRY_LIMIT_DECISION_OPTIONS = [
  'Retry with a different approach',
  'Keep the result as is',
  'Cancel'
] as const

export type RetryLimitEscalationResult =
  | { escalated: true; itemUid: string; eventId: number | null; comment: string }
  | { escalated: false; reason: 'no_linked_item' | 'item_not_found' | 'item_closed' }

/** Collects failure summaries across a Task's dispatches in chronological order. */
export function collectTaskFailureSummaries(db: OrchestrationDb, taskId: string): string[] {
  const rows: readonly unknown[] = db.db
    .prepare(
      `SELECT last_failure FROM dispatch_contexts
        WHERE task_id = ? AND last_failure IS NOT NULL AND trim(last_failure) != ''
        ORDER BY rowid ASC`
    )
    .all(taskId)
  const summaries: string[] = []
  for (const row of rows) {
    if (row && typeof row === 'object' && 'last_failure' in row) {
      const value = Reflect.get(row, 'last_failure')
      if (typeof value === 'string') {
        const cleaned = value.replace(/\s+/g, ' ').trim()
        if (cleaned) {
          summaries.push(cleaned)
        }
      }
    }
  }
  return summaries
}

function parseLinkedBotItemUid(originRef: string | null | undefined): string | null {
  if (!originRef || !originRef.startsWith(BOT_ITEM_ORIGIN_PREFIX)) {
    return null
  }
  const uid = originRef.slice(BOT_ITEM_ORIGIN_PREFIX.length).trim()
  return uid.length > 0 ? uid : null
}

/** Transitions a linked open bot item to `needs_you` (`intent: 'decision'`) carrying failure summaries. */
export function escalateRetryLimitToLinkedItem(args: {
  originRef: string | null | undefined
  taskId: string
  attempts: number
  maxRetries: number
  failureSummaries: readonly string[]
  store: Pick<BotItemsStore, 'get' | 'set'>
  actor: BotItemBotActor
  now?: number
}): RetryLimitEscalationResult {
  const itemUid = parseLinkedBotItemUid(args.originRef)
  if (!itemUid) {
    return { escalated: false, reason: 'no_linked_item' }
  }
  const item = args.store.get(itemUid)
  if (!item) {
    return { escalated: false, reason: 'item_not_found' }
  }
  if (!isOpenBotItemStatus(item.status)) {
    return { escalated: false, reason: 'item_closed' }
  }
  const summaries = args.failureSummaries
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const summaryLines =
    summaries.length > 0
      ? summaries.map((line, index) => `${index + 1}. ${line}`).join('\n')
      : 'No failure detail recorded.'
  const comment = `Verification retry limit reached (${args.attempts}/${args.maxRetries}) for task ${args.taskId}:\n${summaryLines}`
  const prompt = `Task ${args.taskId} failed verification ${args.attempts} times (limit ${args.maxRetries}). How would you like to proceed?`
  const result = args.store.set(
    itemUid,
    {
      status: 'needs_you',
      intent: 'decision',
      comment,
      ask: {
        intent: 'decision',
        context: comment,
        questions: [
          {
            prompt,
            options: RETRY_LIMIT_DECISION_OPTIONS.map((label) => ({ label }))
          }
        ]
      }
    },
    args.actor,
    args.now
  )
  return { escalated: true, itemUid, eventId: result.eventId, comment }
}
