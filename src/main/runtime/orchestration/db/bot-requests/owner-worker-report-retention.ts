// How long what is known of workers' reports is kept: looked over as the app starts and every hour it runs.
import { createChatKnotportSessionIdResolver } from '../../addressing/session-lineage/canonical-knotport-session-id'
import { readAgentSessionRecordStore } from '../../addressing/session-lineage/structured-session-lineage'
import type { OrchestrationDb } from '../orchestration-db'
import { openOwnerWorkerReports } from './owner-worker-reports'

/** Settled reports, what was read beside them and the turns that started workers are kept this long. */
const OWNER_REPORT_KEPT_MS = 30 * 24 * 60 * 60_000

/** Forgets what was settled long ago, with the turns that started its workers. A report still open stays
 *  however long the app was off: nobody has told its owner yet. So does all its chat had with it, which says
 *  what the replies it had may be about. */
export function pruneOwnerWorkerReports(db: OrchestrationDb, now = Date.now()): void {
  const before = now - OWNER_REPORT_KEPT_MS
  const store = readAgentSessionRecordStore()
  const rootOf = createChatKnotportSessionIdResolver(store)
  const waiting = new Set(openOwnerWorkerReports(db).map((row) => rootOf(row.session_id)))
  // Until the chats are read, a session may be of any chat that waits.
  const isKept = (sessionId: string): boolean =>
    store ? waiting.has(rootOf(sessionId)) : waiting.size > 0
  for (const [table, at] of [
    ['owner_worker_reports', 'settled_at'],
    ['owner_report_other_mail', 'read_at']
  ]) {
    const forget = db.db.prepare(`DELETE FROM ${table} WHERE session_id = ? AND ${at} < ?`)
    for (const row of db.db
      .prepare(`SELECT DISTINCT session_id FROM ${table} WHERE ${at} < ?`)
      .all(before)) {
      const sessionId = String(row.session_id)
      if (!isKept(sessionId)) {
        forget.run(sessionId, before)
      }
    }
  }
  db.db
    .prepare(
      'DELETE FROM owner_report_tellings WHERE message_id NOT IN (SELECT message_id FROM owner_worker_reports)'
    )
    .run()
  db.db
    .prepare(
      `DELETE FROM worker_request_turns WHERE started_at < ? AND NOT EXISTS (
         SELECT 1 FROM worker_request_turns same
         JOIN owner_worker_reports report ON report.dispatch_id = same.dispatch_id
         WHERE same.turn_item_id = worker_request_turns.turn_item_id
           AND report.settled_at IS NULL)`
    )
    .run(before)
}
