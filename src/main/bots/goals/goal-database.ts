// Opens bot-goals.sqlite for any store that keeps tables in it. Runs only in the bots DB worker.
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import { ensureIncrementalAutoVacuum } from '../../sqlite/incremental-auto-vacuum'
import { migrateSqliteSchema, type SqliteMigration } from '../../sqlite/sqlite-schema-write-floor'
import SyncDatabase from '../../sqlite/sync-database'
import { ANNOUNCED_AT_MIGRATION, ATTENTION_MIGRATION } from '../../attention/attention-schema'
import { GOALS_STEP, ROLLUP_STEP } from './goal-store-schema'
import { TARGET_MIGRATION } from './goal-target-migration'

/** Every step of the file, in the order they were shipped. */
const MIGRATIONS: readonly SqliteMigration[] = [
  { sql: GOALS_STEP, raisesWriteFloor: true },
  // A presented proposal may have no item now. An older build would take a yes to one and start nothing.
  { sql: ROLLUP_STEP, raisesWriteFloor: true },
  TARGET_MIGRATION,
  ATTENTION_MIGRATION,
  ANNOUNCED_AT_MIGRATION
]

export function openGoalsDatabase(path: string): SyncDatabase {
  const db = new SyncDatabase(path)
  try {
    ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
    db.pragma('busy_timeout = 5000')
    db.pragma('foreign_keys = ON')
    if (migrateSqliteSchema(db, MIGRATIONS) === 'read-only') {
      throw new Error('A newer Knotport changed this computer’s goals. Update to use them.')
    }
    if (path !== ':memory:') {
      db.pragma('journal_mode = WAL')
      hardenSqliteDatabaseFiles(path)
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
