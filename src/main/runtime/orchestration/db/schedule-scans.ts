import { ScheduleScan } from '../../../../shared/orchestration/scheduler'
import type { SqliteRow } from '../../../sqlite/sqlite-statement'
import { batchSize, scanInput, scanVersion, type ScanInput } from '../scheduler/scan/contract'
import type { OrchestrationDbConnection } from './orchestration-db'

export const scanColumns = `
  t.spec,t.parent_id,t.deps AS linked_ids,
  (SELECT group_concat(origin_ref, char(10)) FROM dispatch_contexts
    WHERE task_id=t.id AND origin_ref IS NOT NULL AND status IN ('pending','dispatched')
    ORDER BY id) origins,
  s.fingerprint,s.placement,s.version`

export function taskInput(row: SqliteRow) {
  const deps: unknown = JSON.parse(String(row.linked_ids))
  const links = [
    ...(Array.isArray(deps) ? deps.map((id) => `task:${String(id)}`) : []),
    ...(row.parent_id ? [`parent:${String(row.parent_id)}`] : []),
    ...(row.origins ? String(row.origins).split('\n') : [])
  ].sort()
  return scanInput(`task:${String(row.id)}`, {
    ref: `task:${String(row.id)}`,
    title: String(row.title),
    description: String(row.spec),
    status: String(row.status),
    objective: String(row.objective),
    links
  })
}

export function readPlacement(row: SqliteRow) {
  if (row.version !== scanVersion) {
    return
  }
  try {
    return ScheduleScan.safeParse(JSON.parse(String(row.placement))).data
  } catch {
    // A damaged cache entry is eligible for replacement.
    return undefined
  }
}

// Walk the backlog once per change, hashing full specs on the reader thread.
// Only the next bounded prompt crosses back to the runtime.
export function readScanBatch({ db }: OrchestrationDbConnection, cursor: number) {
  const batch: ScanInput[] = []
  const rows = db
    .prepare(`SELECT t.rowid AS cursor,t.id,t.status,r.objective,
    COALESCE(t.task_title,t.display_name,t.id) title,${scanColumns}
    FROM tasks t JOIN runs r ON t.run_id=r.id
    LEFT JOIN schedule_scans s ON s.task_key='task:' || t.id
    WHERE t.rowid>? AND r.legacy=0 AND t.status IN ('pending','ready','blocked','dispatched')
    ORDER BY t.rowid`)
    .iterate(cursor)
  for (const row of rows) {
    const input = taskInput(row)
    if (row.fingerprint === input.fingerprint && readPlacement(row)) {
      continue
    }
    batch.push(input)
    if (batch.length === batchSize) {
      return { batch, next: Number(row.cursor) }
    }
  }
  return { batch, next: null }
}

export function saveScan(
  { db }: OrchestrationDbConnection,
  input: ScanInput,
  model: string,
  placement: ScheduleScan
) {
  // Independent of the user revision clock. A concurrent drag can never become stale from a scan.
  db.prepare(`INSERT INTO schedule_scans(task_key,fingerprint,version,model,scanned_at,placement)
    VALUES(?,?,?,?,?,?) ON CONFLICT(task_key) DO UPDATE SET
    fingerprint=excluded.fingerprint,version=excluded.version,model=excluded.model,
    scanned_at=excluded.scanned_at,placement=excluded.placement`).run(
    input.key,
    input.fingerprint,
    scanVersion,
    model,
    Date.now(),
    JSON.stringify(placement)
  )
}
