import type { AgentSessionStoreRowWrites } from '../../../native-chat/agent-session-journal/journal-writer-store-row-changes'
import type Database from '../../../sqlite/sync-database'
import { writeAgentSessionStoreRows } from './agent-session-record-rows'

const prefix = 'journal.codex_effort_recovery.'

/** Write dormant preferences in the same transaction, outside the downlevel conversation row. */
function storeAgentSessionEffortRecovery(
  db: Database.Database,
  sessionId: string,
  record: string
): string {
  if (!record.includes('"codexEffortRecovery":')) {
    return record
  }
  const recovery = db
    .prepare(`SELECT json_remove(?1, '$.codexEffortRecovery') AS record,
      json_extract(?1, '$.codexEffortRecovery') AS archive`)
    .get(record)
  if (typeof recovery?.record !== 'string') {
    throw new Error('Codex effort recovery source is unreadable')
  }
  const entries: unknown = typeof recovery.archive === 'string' ? JSON.parse(recovery.archive) : []
  if (Array.isArray(entries) && entries.length > 0) {
    const key = prefix + sessionId
    const saved = db.prepare('SELECT value FROM agent_session_store_meta WHERE key=?').get(key)
    const prior: unknown = typeof saved?.value === 'string' ? JSON.parse(saved.value) : []
    if (!Array.isArray(prior)) {
      throw new Error('Codex effort recovery archive is unreadable')
    }
    const values = new Map([...prior, ...entries].map((entry) => [JSON.stringify(entry), entry]))
    db.prepare(`INSERT INTO agent_session_store_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(
      key,
      JSON.stringify([...values.values()])
    )
  }
  return recovery.record
}

/** The journal writer owns the transaction for both the archive and the record rows. */
export function writeAgentSessionStoreRowsWithEffortRecovery(
  db: Database.Database,
  writes: AgentSessionStoreRowWrites
): void {
  const { upsert, remove } = writes.records
  const recordRows = upsert.map(([sessionId, json]): [string, string] => [
    sessionId,
    storeAgentSessionEffortRecovery(db, sessionId, json)
  ])
  writeAgentSessionStoreRows(db, { ...writes, records: { upsert: recordRows, remove } })
  for (const sessionId of remove) {
    db.prepare('DELETE FROM agent_session_store_meta WHERE key=?').run(prefix + sessionId)
  }
}
