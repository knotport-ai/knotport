import type { OrchestrationDbConnection } from './orchestration-db'

/** Local schedule reservations. Exclude paired hosts and starts queued for a slot. */
export function readShadowDispatches({ db }: OrchestrationDbConnection) {
  return db
    .prepare(`
    SELECT d.id,d.task_id,d.assignee_handle,d.process_incarnation,w.worktree_id,w.stage,
           CASE WHEN json_valid(w.start_options) THEN json_extract(w.start_options,'$.agent') END agent
      FROM dispatch_contexts d
      JOIN tasks t ON d.task_id=t.id
      JOIN runs r ON t.run_id=r.id
      LEFT JOIN worker_dispatches w ON w.dispatch_id=d.id
     WHERE r.legacy=0 AND t.status IN ('pending','ready','blocked','dispatched')
       AND (d.status='dispatched' OR (d.status='pending' AND w.state='starting' AND w.stage='awaiting_agent'))
       AND (w.dispatch_id IS NULL OR (w.stage!='queued_for_agent' AND w.state NOT IN ('succeeded','failed','stopped','abandoned')))
       AND NOT EXISTS(SELECT 1 FROM federated_dispatches f WHERE f.dispatch_id=d.id)
  `)
    .all()
    .map((row) => ({
      id: String(row.id),
      task: String(row.task_id),
      handle: typeof row.assignee_handle === 'string' ? row.assignee_handle : null,
      incarnation: typeof row.process_incarnation === 'string' ? row.process_incarnation : null,
      workspace: typeof row.worktree_id === 'string' ? row.worktree_id : null,
      awaiting: row.stage === 'awaiting_agent',
      agent: typeof row.agent === 'string' ? row.agent : null
    }))
}
