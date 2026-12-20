// Real-state exporters for Track C1 core tasks (C1.1, C1.3, C1.4).
// C1 verifiers grade the candidate git worktree and real SQLite tables directly, so these
// exporters never pollute the candidate git tree; they return structured summaries from real
// OrchestrationDb rows.

import { queryAllIfTable, withReadOnlyDb } from './shared.mjs'

export function exportC11({ dbPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const tasks = queryAllIfTable(db, 'tasks', 'SELECT id, status FROM tasks')
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status FROM dispatch_contexts'
    )
    return {
      artifacts: [],
      summary: {
        taskCount: tasks.length,
        completedTasks: tasks.filter((row) => row.status === 'completed').length,
        dispatchCount: dispatches.length,
        completedDispatches: dispatches.filter((row) => row.status === 'completed').length
      }
    }
  })
}

export function exportC13({ dbPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, retry_of_dispatch_id, last_failure, failure_count FROM dispatch_contexts'
    )
    const failed = dispatches.filter(
      (row) =>
        row.status === 'failed' && typeof row.last_failure === 'string' && row.last_failure.trim()
    )
    const retries = dispatches.filter(
      (row) => typeof row.retry_of_dispatch_id === 'string' && row.retry_of_dispatch_id.trim()
    )
    return {
      artifacts: [],
      summary: {
        dispatchCount: dispatches.length,
        failedCount: failed.length,
        retryCount: retries.length,
        completedRetries: retries.filter((row) => row.status === 'completed').length
      }
    }
  })
}

export function exportC14({ dbPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, brief_context, progress_note FROM dispatch_contexts'
    )
    const driftRecorded = dispatches.filter((row) => {
      const text = `${String(row.brief_context ?? '')} ${String(row.progress_note ?? '')}`
      return text.includes('--- BASE DRIFT ---') || text.includes('"baseDrift"')
    })
    return {
      artifacts: [],
      summary: {
        dispatchCount: dispatches.length,
        driftRecordedCount: driftRecorded.length
      }
    }
  })
}
