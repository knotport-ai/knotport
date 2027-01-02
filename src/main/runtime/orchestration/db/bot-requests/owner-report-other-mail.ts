// Mail a chat's agent took beside the workers' reports its owner is to hear of. Mail read by command shows in
// no turn of the chat, so only this says that the reply after it may be about something else.
import { createChatKnotportSessionIdResolver } from '../../addressing/session-lineage/canonical-knotport-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../../addressing/session-lineage/structured-session-lineage'
import type { OrchestrationDb } from '../orchestration-db'

/** Whether this chat, by its /clear lineage root, has a report still open or a worker still to give one. */
function awaitsReports(db: OrchestrationDb, chatRoot: string): boolean {
  const { lineage } = resolveLineageRunningSession(readAgentSessionRecordStore(), chatRoot)
  const hasOpen = db.db.prepare(
    'SELECT 1 FROM owner_worker_reports WHERE session_id = ? AND settled_at IS NULL LIMIT 1'
  )
  return lineage.some(
    (sessionId) =>
      hasOpen.get(sessionId) !== undefined || db.hasOpenDispatchCreatedBySession(sessionId)
  )
}

/** Keeps when a chat's agent took any other mail while that chat awaits reports: the turn that reads it may
 *  be given one later. Called in the write that reads it, before it is read. */
export function recordOtherMailRead(
  db: OrchestrationDb,
  messageIds: readonly string[],
  sessionId: string,
  now = Date.now()
): void {
  const chatRoot = createChatKnotportSessionIdResolver()(sessionId)
  if (!awaitsReports(db, chatRoot)) {
    return
  }
  db.db
    .prepare(
      `INSERT OR IGNORE INTO owner_report_other_mail (message_id, session_id, read_at)
       SELECT id, ?, ? FROM messages
       WHERE id IN (${messageIds.map(() => '?').join(',')}) AND read = 0
         AND NOT EXISTS (
           SELECT 1 FROM owner_worker_reports WHERE message_id = messages.id OR ask_id = messages.id)`
    )
    .run(chatRoot, now, ...messageIds)
}

/** The other mail this chat's agent took from then on, the chat by its /clear lineage root. */
export function otherMailReadSince(
  db: OrchestrationDb,
  chatRoot: string,
  since: number
): { message_id: string; read_at: number }[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the query selects exactly this row shape.
  return db.db
    .prepare(
      'SELECT message_id, read_at FROM owner_report_other_mail WHERE session_id = ? AND read_at >= ?'
    )
    .all(chatRoot, since) as { message_id: string; read_at: number }[]
}
