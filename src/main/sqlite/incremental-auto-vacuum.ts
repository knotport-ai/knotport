import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { hardenSqliteDatabaseFiles } from './harden-database-files'
import type SyncDatabase from './sync-database'

const MAX_INLINE_CONVERSION_BYTES = 64 * 1024 * 1024
const DEFAULT_INCREMENTAL_VACUUM_PAGES = 200

/** Ensure owner-only parent directory (0o700), open pragmas (INCREMENTAL auto_vacuum, WAL, FK), and harden files (0o600). */
export function ensureSqliteParentDir(dbPath: string): void {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  }
}

export function configureSqliteDefaults(
  db: SyncDatabase,
  dbPath: string,
  options: { synchronous?: 'NORMAL' | 'FULL' } = {}
): void {
  ensureIncrementalAutoVacuum(db)
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL')
  }
  if (options.synchronous) {
    db.pragma(`synchronous = ${options.synchronous}`)
  }
  db.pragma('foreign_keys = ON')
  hardenSqliteDatabaseFiles(dbPath)
}

/** Enable PRAGMA auto_vacuum = INCREMENTAL on a new DB, or convert a small legacy auto_vacuum = 0 DB once. */
export function ensureIncrementalAutoVacuum(
  db: SyncDatabase,
  options: { allowVacuumConversion?: boolean } = {}
): void {
  const mode = Number(db.pragma('auto_vacuum', { simple: true }))
  if (mode !== 0) {
    return
  }
  const pageCount = Number(db.pragma('page_count', { simple: true }))
  if (pageCount === 0) {
    db.pragma('auto_vacuum = INCREMENTAL')
    return
  }
  if (options.allowVacuumConversion === false) {
    return
  }
  const pageSize = Number(db.pragma('page_size', { simple: true }))
  const freelistCount = Number(db.pragma('freelist_count', { simple: true }))
  const liveBytes = Math.max(0, pageCount - freelistCount) * pageSize
  if (liveBytes > MAX_INLINE_CONVERSION_BYTES) {
    return
  }
  try {
    db.exec('PRAGMA auto_vacuum = INCREMENTAL; VACUUM;')
  } catch {
    // Best-effort conversion; lock contention or read-only files must not block database open.
  }
}

/** Reclaim a bounded batch of freelist pages when the database uses incremental auto_vacuum. */
export function runBoundedIncrementalVacuum(
  db: SyncDatabase,
  pages = DEFAULT_INCREMENTAL_VACUUM_PAGES
): void {
  if (db.isTransaction) {
    return
  }
  try {
    if (Number(db.pragma('auto_vacuum', { simple: true })) === 2) {
      db.pragma(`incremental_vacuum(${Math.max(1, Math.trunc(pages))})`)
    }
  } catch {
    // Best-effort page reclamation after bulk deletes.
  }
}
