import { WORKER_SETTLED_STATES } from '../../terminal-authority/release/worker-terminal-ownership'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { WORKER_DISPATCH_WORKTREE_EXPR } from './worker-created-worktrees'

/** The workspaces some worker still needs: it runs there, for this computer or a paired one, its report is
 *  unread or its owner still to hear of it, or a worker's terminal or chat there is held open. */
export function workspacesWorkersHold(
  db: OrchestrationDbConnection,
  workspaceIds: readonly string[]
): Set<string> {
  if (workspaceIds.length === 0) {
    return new Set()
  }
  const settled = WORKER_SETTLED_STATES.map((state) => `'${state}'`).join(', ')
  const heldTerminal = (which: string): string =>
    `EXISTS (SELECT 1 FROM worker_terminal_resources AS t
              WHERE ${which} AND t.release_state <> 'released')`
  const rows = db.db
    .prepare(
      `SELECT target.value AS id
         FROM json_each(?) AS target
        WHERE EXISTS (
          SELECT 1 FROM worker_dispatches AS w
           WHERE (${WORKER_DISPATCH_WORKTREE_EXPR}) = target.value
             AND (w.state NOT IN (${settled})
               OR EXISTS (SELECT 1 FROM unread_worker_report_dispatches AS u
                           WHERE u.dispatch_id = w.dispatch_id)
               OR EXISTS (SELECT 1 FROM owner_worker_reports AS o
                           WHERE o.dispatch_id = w.dispatch_id AND o.settled_at IS NULL)
               OR ${heldTerminal('t.owner_dispatch_id = w.dispatch_id')}))
           OR EXISTS (
          SELECT 1 FROM remote_dispatch_attachments AS r
           WHERE r.worktree_id = target.value
             AND (r.state NOT IN (${settled})
               OR ${heldTerminal('t.owner_dispatch_id = r.dispatch_id')}))
           OR ${heldTerminal('t.worktree_id = target.value')}`
    )
    .all(JSON.stringify(workspaceIds))
  return new Set(rows.map((row) => String(row.id)))
}
