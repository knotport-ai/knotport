import SyncDatabase from '../../sqlite/sync-database'

/** Bump only with additive DDL below; a newer file opens read-only, never rebuilt. */
export const SCHEMA_VERSION = 1

export const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS identities(
  knotport_session_id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_links(
  execution_host TEXT NOT NULL,
  wsl_distro TEXT NOT NULL,
  agent TEXT NOT NULL,
  provider_session_id TEXT NOT NULL,
  locator TEXT NOT NULL,
  knotport_session_id TEXT NOT NULL REFERENCES identities(knotport_session_id),
  UNIQUE(execution_host, wsl_distro, agent, provider_session_id, locator)
);`

/** Like the chat journal: migrate older files additively, open newer ones read-only. */
export function openIdentityDatabase(
  path: string,
  busyTimeoutMs: number
): { db: SyncDatabase; readOnly: boolean } {
  const busyTimeout = `busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))}`
  const db = new SyncDatabase(path)
  let stored: number
  try {
    db.pragma(busyTimeout)
    stored = Number(db.pragma('user_version', { simple: true }))
  } catch (error) {
    db.close()
    throw error
  }
  if (stored > SCHEMA_VERSION) {
    db.close()
    const readOnly = new SyncDatabase(path, { readonly: true, fileMustExist: true })
    readOnly.pragma(busyTimeout)
    return { db: readOnly, readOnly: true }
  }
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('foreign_keys = ON')
    if (stored < SCHEMA_VERSION) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec(SCHEMA_SQL)
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) {
          db.exec('ROLLBACK')
        }
        throw error
      }
    }
    return { db, readOnly: false }
  } catch (error) {
    db.close()
    throw error
  }
}
