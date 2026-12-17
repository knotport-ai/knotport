import type { BoardSeed, ScheduleTask, Touch } from '../../../../shared/orchestration/scheduler'
import type { ScheduleSource } from '../db/schedule-source'

function scopes(workspace?: string | null): Touch[] {
  // Dispatches expose the worktree identity, but no narrower path manifest.
  return workspace ? [{ root: workspace, path: '.', kind: 'dir' }] : []
}

export function projectTasks(source: ScheduleSource, cards: BoardSeed[]) {
  const estimateMs = 5 * 60000
  const byDispatch = new Map<string, string>()
  const byBot = new Map<string, string>()
  const tasks = new Map<string, ScheduleTask>()
  for (const card of cards) {
    if (card.botUid) {
      byBot.set(card.botUid, card.key)
    }
    for (const id of card.dispatchIds) {
      byDispatch.set(id, card.key)
    }
    tasks.set(card.key, {
      key: card.key,
      status: card.status,
      after: [],
      touches: scopes(card.workspace),
      preference: source.preferences.get(card.key),
      queuedAt: card.updatedAt,
      estimateMs,
      priority: card.status === 'queued' ? 40 : 75,
      checkpointable: false
    })
  }
  const keys = new Map<string, string>()
  for (const row of source.rows) {
    const key =
      (row.dispatchId && byDispatch.get(row.dispatchId)) ||
      (row.botUid && byBot.get(row.botUid)) ||
      `task:${row.taskId}`
    keys.set(row.taskId, key)
  }
  for (const row of source.rows) {
    const key = keys.get(row.taskId)!
    const existing = tasks.get(key)
    const after = new Set(existing?.after)
    let blocked = row.status === 'blocked'
    for (const id of row.deps) {
      const dep = keys.get(id)
      if (!dep) {
        blocked = true
      } else if (dep !== key) {
        after.add(dep)
      }
    }
    const running = row.running || existing?.status === 'running'
    const touches = [...(existing?.touches ?? []), ...scopes(row.workspace)]
    tasks.set(key, {
      key,
      account: row.agent ?? undefined,
      after: [...after],
      touches,
      queuedAt: row.created,
      startedAt: existing?.startedAt ?? row.started,
      estimateMs,
      priority: running ? 80 : blocked ? 70 : 45,
      checkpointable: false,
      status: running ? 'running' : blocked ? 'blocked' : 'queued',
      preference: source.preferences.get(key),
      work: existing?.work ?? {
        runId: row.runId,
        objective: row.objective,
        taskId: row.taskId,
        dispatchId: row.dispatchId,
        title: row.title
      }
    })
  }
  return [...tasks.values()]
}
