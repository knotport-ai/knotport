// A `worker-start --retry-of` refused at the verification retry limit puts the linked item in Needs you, so the
// owner decides what happens next instead of the refusal ending in the bot's chat.
import {
  collectTaskFailureSummaries,
  escalateRetryLimitToLinkedItem,
  taskOriginRef
} from '../../../../../orchestration/workers/verification/verification-retry-escalation'
import { RETRY_LIMIT_REACHED_CODE } from '../../../../../orchestration/db/tasks/task-start-claim'
import { sessionCallerOf } from '../../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../../orchestration/orchestration-error'
import type { RpcContext } from '../../../../core'
import { itemsWriter, type BotItemWriter } from '../../../bots-items-caller'
import { BOT_ITEM_ORIGIN_PREFIX } from '../../../bots-items-worker-origin'

type RetryLimit = { taskId: string; retryOf: string; attempts: number; maxRetries: number }

function retryLimitOf(error: unknown): RetryLimit | null {
  if (!(error instanceof OrchestrationError) || error.code !== RETRY_LIMIT_REACHED_CODE) {
    return null
  }
  const { data } = error
  if (typeof data !== 'object' || data === null) {
    return null
  }
  const { taskId, retryOf, attempts, maxRetries }: Partial<Record<keyof RetryLimit, unknown>> = data
  return typeof taskId === 'string' &&
    typeof retryOf === 'string' &&
    typeof attempts === 'number' &&
    typeof maxRetries === 'number'
    ? { taskId, retryOf, attempts, maxRetries }
    : null
}

/** The bot chat that asked for the retry; null for any other caller, which has no items to move. */
function writerOfCaller(ctx: RpcContext): BotItemWriter | null {
  try {
    return itemsWriter(sessionCallerOf(ctx.orchestrationCaller)?.sessionId ?? undefined, {
      runtime: ctx.runtime,
      pairedDeviceId: undefined
    })
  } catch {
    return null
  }
}

async function escalate(ctx: RpcContext, limit: RetryLimit): Promise<boolean> {
  const writer = writerOfCaller(ctx)
  const store = writer ? await ctx.runtime.botItems.existingStore() : null
  if (!writer || !store) {
    return false
  }
  const db = ctx.runtime.getOrchestrationDb()
  // A worker linked by hand (`bot item link`) carries no origin of its own.
  const linked = async () => (await store.itemsLinking('dispatch', [limit.retryOf], 1))[0]
  const origin = taskOriginRef(db, limit.taskId)
  const uid = origin ? null : await linked()
  const result = await escalateRetryLimitToLinkedItem({
    originRef: origin ?? (uid ? `${BOT_ITEM_ORIGIN_PREFIX}${uid}` : null),
    ...limit,
    failureSummaries: collectTaskFailureSummaries(db, limit.taskId),
    store,
    actor: writer.actor
  })
  if (result.escalated) {
    ctx.runtime.botItems.changed([{ uid: result.itemUid, ownerBotId: writer.bot.id }])
  }
  return result.escalated
}

/** Runs a start; at the retry limit its refusal stands, and says that the item now asks the owner. */
export async function escalatingRetryLimit<T>(
  ctx: RpcContext,
  start: () => Promise<T>
): Promise<T> {
  try {
    return await start()
  } catch (error) {
    const limit = retryLimitOf(error)
    if (!limit || !(error instanceof OrchestrationError)) {
      throw error
    }
    const escalated = await escalate(ctx, limit).catch((failure: unknown) => {
      console.warn('[orchestration] could not move the item at its retry limit', failure)
      return false
    })
    throw escalated
      ? new OrchestrationError(
          error.code,
          `Task ${limit.taskId} reached the verification retry limit (${limit.attempts}/${limit.maxRetries}), so its item is now in Needs you. Wait for your owner's answer; if they choose another try, pass --force-retry --reason '<their answer>'. No worker was started.`,
          { ...limit, effectsApplied: false, itemEscalated: true }
        )
      : error
  }
}
