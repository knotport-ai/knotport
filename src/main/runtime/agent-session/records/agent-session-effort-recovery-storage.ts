import type { AgentSessionStoreRowWrites } from '../../../native-chat/agent-session-journal/journal-writer-store-row-changes'
import type Database from '../../../sqlite/sync-database'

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

export function writeAgentSessionRecordRows(
  db: Database.Database,
  writes: AgentSessionStoreRowWrites['records']
): void {
  const upsertRecord = db.prepare(
    'INSERT INTO agent_session_records (session_id, record_json) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET record_json = excluded.record_json'
  )
  for (const [sessionId, json] of writes.upsert) {
    upsertRecord.run(sessionId, storeAgentSessionEffortRecovery(db, sessionId, json))
  }
  for (const sessionId of writes.remove) {
    db.prepare('DELETE FROM agent_session_records WHERE session_id = ?').run(sessionId)
    db.prepare('DELETE FROM agent_session_store_meta WHERE key=?').run(prefix + sessionId)
  }
}
