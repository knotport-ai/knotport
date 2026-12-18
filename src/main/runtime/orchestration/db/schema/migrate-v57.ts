import type { OrchestrationDb } from '../orchestration-db'

/** The harness profile and isolation reason a Dispatch was started with (`--harness-profile`,
 *  `--isolation`). Recorded only; nothing reads them to change how a worker runs. Skipped when present. */
export function migrateV57(this: OrchestrationDb, current: number): void {
  if (current >= 57) {
    return
  }
  for (const column of ['harness_profile', 'isolation_reason']) {
    if (!this.hasColumn('dispatch_contexts', column)) {
      this.db.exec(`ALTER TABLE dispatch_contexts ADD COLUMN ${column} TEXT`)
    }
  }
}
