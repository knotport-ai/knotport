// The Dispatches of a chat's that a page of it tells of, however long ago it started them: by the ids
// the page names, and by who sent its mail. Each is one indexed lookup, so none lists the chat's work.
import type { OrchestrationDbConnection } from '../orchestration-db'

/** A piece of mail's sender, and when it was sent. */
export type SessionMailSender = {
  /** The mailbox addresses it is known by. */
  handles: readonly string[]
  knotportSessionId: string | null
  sentAt: number
}

// The newest one its sender had started by then, as mail is told apart when a sender ran several.
const startedBy = (assignee: 'assignee_handle' | 'assignee_knotport_session_id'): string =>
  `SELECT id, rowid AS started FROM dispatch_contexts
    WHERE ${assignee} = ? AND +creator_knotport_session_id = ?
      AND CAST(strftime('%s', COALESCE(dispatched_at, created_at)) AS INTEGER) * 1000 <= ?
    ORDER BY rowid DESC LIMIT 1`

const idOf = (row: unknown): string[] =>
  typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'string'
    ? [row.id]
    : []

/** Only Dispatches this chat created; one another chat did is never told. At most one for each id and each
 *  sender: the newest that one had started, by whichever address it is known. */
export function readSessionDispatchIdsNamed(
  { db }: OrchestrationDbConnection,
  knotportSessionId: string,
  named: { dispatchIds: readonly string[]; senders: readonly SessionMailSender[] }
): string[] {
  const found = new Set(
    db
      .prepare(
        `SELECT id FROM dispatch_contexts
          WHERE id IN (SELECT value FROM json_each(?)) AND +creator_knotport_session_id = ?`
      )
      .all(JSON.stringify(named.dispatchIds), knotportSessionId)
      .flatMap(idOf)
  )
  const byHandle = db.prepare(startedBy('assignee_handle'))
  const bySession = db.prepare(startedBy('assignee_knotport_session_id'))
  for (const { handles, knotportSessionId: sender, sentAt } of named.senders) {
    const rows = [
      ...handles.map((handle) => byHandle.get(handle, knotportSessionId, sentAt)),
      ...(sender === null ? [] : [bySession.get(sender, knotportSessionId, sentAt)])
    ]
    const newest = rows.reduce(
      (one, other) => (Number(other?.started ?? 0) > Number(one?.started ?? 0) ? other : one),
      undefined
    )
    for (const id of idOf(newest)) {
      found.add(id)
    }
  }
  return [...found]
}
