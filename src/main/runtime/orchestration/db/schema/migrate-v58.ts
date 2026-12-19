import type { OrchestrationDb } from '../orchestration-db'

/** Additive budget/pacing columns on dispatch_contexts and completion criteria/attempt counters
 *  on tasks. Each column check is idempotent so existing databases upgrade cleanly. */
export function migrateV58(this: OrchestrationDb, current: number): void {
  if (current >= 58) {
    return
  }
  const dispatchColumns: readonly [string, string][] = [
    ['time_budget_ms', 'INTEGER'],
    ['token_budget', 'INTEGER'],
    ['pacing', 'TEXT']
  ]
  for (const [column, type] of dispatchColumns) {
    if (!this.hasColumn('dispatch_contexts', column)) {
      this.db.exec(`ALTER TABLE dispatch_contexts ADD COLUMN ${column} ${type}`)
    }
  }
  const taskColumns: readonly [string, string][] = [
    ['done_means', 'TEXT'],
    ['checks', 'TEXT'],
    ['attempts', 'INTEGER NOT NULL DEFAULT 0']
  ]
  for (const [column, type] of taskColumns) {
    if (!this.hasColumn('tasks', column)) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN ${column} ${type}`)
    }
  }
}
