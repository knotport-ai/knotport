import type { OrchestrationDb } from '../../db/orchestration-db'

/**
 * Wakes the schedule scanner when a task, its run objective or its dispatch link changes.
 * A rolled-back write can wake a read, but cannot supply a task to the prompt.
 */
export function installScheduleTriggers(
  db: OrchestrationDb,
  signal: AbortSignal,
  onTaskChanged: (taskId: string) => void
) {
  db.db.function('schedule_changed', (key: unknown) => {
    if (!signal.aborted) {
      onTaskChanged(String(key))
    }
    return null
  })
  db.db.exec(`
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_added AFTER INSERT ON main.tasks
      BEGIN SELECT schedule_changed(NEW.id); END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_edited AFTER UPDATE ON main.tasks
      WHEN OLD.spec IS NOT NEW.spec OR OLD.status IS NOT NEW.status OR OLD.deps IS NOT NEW.deps
        OR OLD.task_title IS NOT NEW.task_title OR OLD.display_name IS NOT NEW.display_name
        OR OLD.run_id IS NOT NEW.run_id OR OLD.parent_id IS NOT NEW.parent_id
      BEGIN SELECT schedule_changed(NEW.id); END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_removed AFTER DELETE ON main.tasks
      BEGIN SELECT schedule_changed(OLD.id);
      DELETE FROM schedule_scans WHERE task_key='task:' || OLD.id; END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_objective AFTER UPDATE ON main.runs
      WHEN OLD.objective IS NOT NEW.objective OR OLD.legacy IS NOT NEW.legacy
      BEGIN SELECT schedule_changed(id) FROM tasks WHERE run_id=NEW.id; END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_linked AFTER INSERT ON main.dispatch_contexts
      WHEN NEW.origin_ref IS NOT NULL BEGIN SELECT schedule_changed(NEW.task_id); END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_link_changed AFTER UPDATE ON main.dispatch_contexts
      WHEN OLD.origin_ref IS NOT NEW.origin_ref OR (NEW.origin_ref IS NOT NULL AND NEW.status IS NOT OLD.status)
      BEGIN SELECT schedule_changed(NEW.task_id); END;
    CREATE TEMP TRIGGER IF NOT EXISTS schedule_unlinked AFTER DELETE ON main.dispatch_contexts
      WHEN OLD.origin_ref IS NOT NULL BEGIN SELECT schedule_changed(OLD.task_id); END;
  `)
}
