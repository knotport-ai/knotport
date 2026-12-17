import {
  ensureSqliteParentDir,
  ensureIncrementalAutoVacuum
} from '../../sqlite/incremental-auto-vacuum'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import { PRIVATE_COPILOT_DDL } from './private-copilot-store-rows'

/** Account activation waits for schema creation and permission hardening in the chat worker. */
export function preparePrivateCopilotDatabase(path: string): void {
  ensureSqliteParentDir(path)
  const db = new SyncDatabase(path, { timeout: 5000 })
  try {
    ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
    db.pragma('journal_mode = WAL')
    db.exec(PRIVATE_COPILOT_DDL)
    hardenSqliteDatabaseFiles(path)
  } finally {
    db.close()
  }
}
