import { readPlacement, scanColumns, taskInput } from './schedule-scans'
import {
  Preference,
  type ScheduleScan,
  type Propose,
  type ProposalResult
} from '../../../../shared/orchestration/scheduler'
import type { OrchestrationDbConnection } from './orchestration-db'
import { exposeUtcTimestamp } from './utc-timestamp'

/** SQLite compares and writes in one statement on the runtime's existing writer. */
export function saveProposal({ db }: OrchestrationDbConnection, change: Propose): ProposalResult {
  const result = db
    .prepare(`
    INSERT INTO schedule_preferences(task_key,revision,preference)
    SELECT ?,?+1,? WHERE COALESCE((SELECT MAX(revision) FROM schedule_preferences),0)=?
    ON CONFLICT(task_key) DO UPDATE SET revision=excluded.revision,preference=excluded.preference
  `)
    .run(change.key, change.revision, JSON.stringify(change.preference), change.revision)
  if (result.changes) {
    return { revision: change.revision + 1 }
  }
  return {
    rejected: 'stale',
    revision: Number(
      db.prepare('SELECT MAX(revision) AS revision FROM schedule_preferences').get()?.revision ?? 0
    )
  }
}

export type ScheduleSource = ReturnType<typeof readScheduleSource>
export function readScheduleSource(
  { db }: OrchestrationDbConnection,
  cardKeys: string[] | null = null
) {
  const preferences = new Map<string, Preference>()
  const preferenceRevisions = new Map<string, number>()
  const resetKeys = new Set<string>()
  let revision = 0
  for (const row of db
    .prepare('SELECT task_key,revision,preference FROM schedule_preferences')
    .all()) {
    revision = Math.max(revision, Number(row.revision))
    // A reset is a tombstone so the global revision stays monotonic.
    const preference = Preference.nullable().parse(JSON.parse(String(row.preference)))
    if (preference) {
      preferences.set(String(row.task_key), preference)
      preferenceRevisions.set(String(row.task_key), Number(row.revision))
    } else {
      resetKeys.add(String(row.task_key))
    }
  }
  const scans = new Map<string, { fingerprint: string; placement: ScheduleScan }>()
  if (cardKeys?.length) {
    for (const row of db
      .prepare(`SELECT task_key,fingerprint,placement,version FROM schedule_scans
      WHERE task_key IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(cardKeys))) {
      const placement = readPlacement(row)
      if (placement) {
        scans.set(String(row.task_key), { fingerprint: String(row.fingerprint), placement })
      }
    }
  }
  // Completed prerequisites drop out. A failed or removed dependency must never unblock a task.
  const rows = db
    .prepare(`
    SELECT t.id,t.run_id,r.objective,COALESCE(t.task_title,t.display_name,t.id) title,
      t.created_at,t.status,d.id dispatch,d.origin_ref,d.dispatched_at,d.status dispatch_status,
      w.worktree_id,w.stage,CASE WHEN json_valid(w.start_options) THEN json_extract(w.start_options,'$.agent') END agent,
      f.dispatch_id federated, ${scanColumns},
      (SELECT json_group_array(dep.value) FROM json_each(t.deps) dep
        LEFT JOIN tasks p ON p.id=dep.value WHERE p.status IS NOT 'completed') deps
    FROM tasks t JOIN runs r ON t.run_id=r.id
    LEFT JOIN schedule_scans s ON s.task_key='task:' || t.id
    LEFT JOIN dispatch_contexts d ON d.task_id=t.id AND d.status IN ('pending','dispatched')
    LEFT JOIN worker_dispatches w ON w.dispatch_id=d.id
    LEFT JOIN federated_dispatches f ON f.dispatch_id=d.id
    WHERE t.status IN ('pending','ready','blocked','dispatched') AND r.legacy=0
    ORDER BY t.created_at DESC,t.id,d.created_at DESC
  `)
    .all()
    .map((row) => {
      const placement = readPlacement(row)
      if (placement) {
        const input = taskInput(row)
        if (input.fingerprint === row.fingerprint) {
          scans.set(input.key, { fingerprint: input.fingerprint, placement })
        }
      }
      const deps: unknown = JSON.parse(String(row.deps))
      return {
        taskId: String(row.id),
        runId: String(row.run_id),
        objective: String(row.objective),
        title: String(row.title),
        status: String(row.status),
        dispatchId: row.dispatch ? String(row.dispatch) : null,
        botUid:
          typeof row.origin_ref === 'string' && row.origin_ref.startsWith('bot-item:')
            ? row.origin_ref.slice(9)
            : null,
        workspace: row.worktree_id ? String(row.worktree_id) : null,
        created: Date.parse(exposeUtcTimestamp(String(row.created_at))!),
        started: row.dispatched_at
          ? Date.parse(exposeUtcTimestamp(String(row.dispatched_at))!)
          : undefined,
        agent: !row.federated && typeof row.agent === 'string' ? row.agent : null,
        running: row.dispatch_status === 'dispatched' && row.stage !== 'queued_for_agent',
        deps: Array.isArray(deps) ? deps.map(String) : []
      }
    })
  const durations = db
    .prepare(`SELECT (unixepoch(completed_at)-unixepoch(dispatched_at))*1000 AS duration
    FROM dispatch_contexts WHERE status='completed' AND completed_at>dispatched_at
    ORDER BY rowid DESC LIMIT 64`)
    .all()
    .map((row) => Number(row.duration))
    .toReversed()
  return { revision, preferences, preferenceRevisions, rows, durations, scans, resetKeys }
}
