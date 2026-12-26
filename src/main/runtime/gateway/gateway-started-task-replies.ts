import { isDeepStrictEqual } from 'node:util'
import { GatewayTaskSchema, GatewayRecordSchema } from '../../../shared/gateway/gateway-v1'
import type Database from '../../sqlite/sync-database'
import type { GatewayFact } from './gateway-shadow-facts'

export function hasStartedReply(db: Database, sessionId: string): boolean {
  return !!db
    .prepare(
      "SELECT 1 FROM gateway_projection WHERE scope = 'startedTask' AND kind = 'attention' AND id = ?"
    )
    .get(`started-task-outcome:${sessionId}`)
}

// The chat and the journal report the same first turn in either order. Keep its
// richer reply under the durable task scope. Later turns have their own occurrences.
export function projectChatReply(
  db: Database,
  put: (fact: GatewayFact) => void,
  fact: GatewayFact
): boolean {
  if (fact.kind !== 'attention' || fact.attention.kind !== 'information') {
    return false
  }
  const reply = fact.attention
  if (!reply.taskId?.startsWith('gateway-task:') || !reply.id.startsWith('bot-chat-reply:')) {
    return false
  }
  const row = db
    .prepare(
      "SELECT record FROM gateway_projection WHERE scope = 'startedTask' AND kind = 'task' AND id = ?"
    )
    .get(reply.taskId)
  if (!row) {
    return false
  }
  const record = GatewayRecordSchema.parse(JSON.parse(String(row.record)))
  if (
    record.kind !== 'task' ||
    (record.task.completedAt !== undefined && reply.occurredAt !== record.task.completedAt)
  ) {
    return false
  }
  const id = `started-task-outcome:${reply.taskId.slice('gateway-task:'.length)}`
  const previous = db
    .prepare(
      "SELECT record FROM gateway_projection WHERE scope = 'startedTask' AND kind = 'attention' AND id = ?"
    )
    .get(id)
  const attention = { ...reply, id }
  const prior = previous && GatewayRecordSchema.parse(JSON.parse(String(previous.record)))
  if (prior?.kind !== 'attention' || !isDeepStrictEqual(prior.attention, attention)) {
    put({ kind: 'attention', attention })
  }
  return true
}

export function settleStartedTask(
  db: Database,
  sessionId: string,
  status: 'completed' | 'failed' | 'cancelled',
  at: number,
  put: (fact: GatewayFact) => void
): void {
  const row = db
    .prepare(`UPDATE gateway_started_tasks SET settled = 1
        WHERE session_id = ? AND settled = 0 RETURNING task`)
    .get(sessionId)
  if (!row) {
    return
  }
  const task = GatewayTaskSchema.parse(JSON.parse(String(row.task)))
  put({ kind: 'task', task: { ...task, status, completedAt: at } })
  if (status !== 'cancelled' && !hasStartedReply(db, sessionId)) {
    put({
      kind: 'attention',
      attention: {
        kind: 'information',
        id: `started-task-outcome:${sessionId}`,
        taskId: task.id,
        outcome: status,
        summary: status === 'completed' ? 'Task completed' : 'Task failed',
        occurredAt: at
      }
    })
  }
}
