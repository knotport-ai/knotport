// The open item a finished worker's report was started for, read from the item store when the report
// is shown. Guidance only: any failure or a slow read shows the report without it.
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'
import type { StructuredMailReportItem } from '../runtime/orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host-contract'
import { currentCompletionReportDispatchId } from '../runtime/orchestration/workers/reports/report-follow-up-action'
import { dispatchItemUid } from './bot-item-dispatch-facts'
import type { BotItemsRemote } from './bot-items-ops'

const REPORT_ITEM_READ_TIMEOUT_MS = 2_000

/** Reads, from `items`' store, the open item a finished worker's report was started for, and where
 *  that item's work started. */
export function botItemOfReport(items: { store(): BotItemsRemote }): StructuredMailReportItem {
  return async (db, message) => {
    const dispatchId = currentCompletionReportDispatchId(db, message)
    const uid = dispatchId ? dispatchItemUid(db, dispatchId) : null
    if (!uid) {
      return null
    }
    // The report may arrive before the dispatch watcher. Reuse its settlement revision so
    // either order produces the same review without acknowledging it on delivery.
    const fact = await withTimeout(
      (async () => {
        const store = items.store()
        const settled = dispatchId && db.getDispatchContextById(dispatchId)?.completed_at
        const at = settled ? Date.parse(exposeUtcTimestamp(settled) ?? '') : Number.NaN
        if (dispatchId && Number.isFinite(at)) {
          await store
            .recordWorkerReviews([{ uid, ref: dispatchId, dispatch: dispatchId, at }])
            .catch(() => undefined)
        }
        return store.reportFact(uid)
      })(),
      REPORT_ITEM_READ_TIMEOUT_MS,
      null
    )
    if (!fact || !isOpenBotItemStatus(fact.item.status)) {
      return null
    }
    const { item, startedIn } = fact
    return {
      number: item.number,
      title: item.title,
      status: item.status,
      doneMeans: item.doneMeans,
      ...(startedIn ? { startedIn } : {})
    }
  }
}
