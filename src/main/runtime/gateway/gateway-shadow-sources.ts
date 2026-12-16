import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { GatewayAttention } from '../../../shared/gateway/gateway-v1'
import type { TaskStatus } from '../orchestration/db/orchestration-records'
import { readHostWorkerApprovals } from '../orchestration/crew/crew-query'
import { exposeUtcTimestamp } from '../orchestration/db/utc-timestamp'
import type { GatewayFact } from './gateway-shadow-store'
import type { GatewayInformation } from './gateway-shadow'
import { readGatewaySourceDatabase as readDatabase } from './gateway-source-database'
import { compactGatewayText } from './gateway-compact-text'

const taskStatuses = {
  pending: 'pending',
  ready: 'ready',
  dispatched: 'running',
  completed: 'completed',
  failed: 'failed',
  blocked: 'blocked'
} as const satisfies Record<TaskStatus, string>

const taskRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    task_title: z.string().nullable(),
    display_name: z.string().nullable(),
    status: z.enum(['pending', 'ready', 'dispatched', 'completed', 'failed', 'blocked']),
    created_at: z.string(),
    completed_at: z.string().nullable(),
    attempt_id: z.string().nullable()
  })
)

const gateRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    task_id: z.string(),
    question: z.string(),
    status: z.enum(['pending', 'resolved', 'timeout']),
    resolution: z.string().nullable(),
    created_at: z.string(),
    resolved_at: z.string().nullable()
  })
)

const botWorkRow = lazyZodSchema(() => z.object({ task_id: z.string(), bot_id: z.string() }))
const mailRow = lazyZodSchema(() =>
  z.object({
    message_id: z.string(),
    task_id: z.string(),
    body: z.string(),
    status: z.enum(['pending', 'answered', 'closed']),
    created_at: z.string(),
    answer_message_id: z.string().nullable(),
    answer_body: z.string().nullable()
  })
)

function time(value: string | null): number | undefined {
  const result = Date.parse(exposeUtcTimestamp(value) ?? '')
  return Number.isFinite(result) && result >= 0 ? result : undefined
}

function decision(
  value: Omit<Extract<GatewayAttention, { kind: 'decision' }>, 'kind'>
): GatewayFact {
  return { kind: 'attention', attention: { kind: 'decision', ...value } }
}

function textResolution(value: string | null) {
  const text = compactGatewayText(value ?? '', 240)
  return text ? { answer: { kind: 'text' as const, text } } : undefined
}

export async function isGatewayDispatchAnnouncement(
  path: string,
  origin: NonNullable<GatewayInformation['origin']>
): Promise<boolean> {
  return (
    (await readDatabase(path, (db) => {
      const sql =
        origin.kind === 'session'
          ? 'SELECT 1 FROM dispatch_contexts WHERE assignee_knotport_session_id = ? LIMIT 1'
          : 'SELECT 1 FROM dispatch_contexts WHERE assignee_pane_key = ? LIMIT 1'
      return !!db.prepare(sql).get(origin.id)
    })) ?? false
  )
}

export async function readGatewayOrchestration(
  orchestrationFile: string,
  botWorkFile: string
): Promise<GatewayFact[]> {
  const work = await readDatabase(botWorkFile, (db) =>
    db
      .prepare(`SELECT task_id, bot_id FROM bot_work
        WHERE host = 'local' AND closed_at IS NULL ORDER BY created_at, generation, id`)
      .all()
      .map((row) => botWorkRow.parse(row))
  )
  const botForTask = new Map(work?.map((row) => [row.task_id, row.bot_id]))
  return (
    (await readDatabase(orchestrationFile, (db) => {
      const facts: GatewayFact[] = []
      for (const raw of db
        .prepare(`SELECT t.id, t.task_title, t.display_name, t.status, t.created_at, t.completed_at,
          CASE WHEN t.status IN ('completed', 'failed') THEN (
            SELECT d.id FROM dispatch_contexts d WHERE d.task_id = t.id ORDER BY d.rowid DESC LIMIT 1
          ) END AS attempt_id
          FROM tasks t`)
        .all()) {
        const row = taskRow.parse(raw)
        const id = `task:${row.id}`
        const title = compactGatewayText(row.task_title || row.display_name || 'Task', 160)
        const status = taskStatuses[row.status]
        const createdAt = time(row.created_at) ?? 0
        const completedAt = time(row.completed_at)
        const botId = botForTask.get(row.id)
        facts.push({
          kind: 'task',
          task: {
            id,
            title,
            status,
            createdAt,
            ...(botId === undefined ? {} : { botId }),
            ...(completedAt === undefined ? {} : { completedAt })
          }
        })
        if (status === 'completed' || status === 'failed') {
          facts.push({
            kind: 'attention',
            attention: {
              kind: 'information',
              id: `task-outcome:${row.id}:${row.attempt_id ?? 'initial'}:${status}:${completedAt ?? createdAt}`,
              taskId: id,
              outcome: status,
              summary: status === 'completed' ? 'Task completed' : 'Task failed',
              occurredAt: completedAt ?? createdAt
            }
          })
        }
      }
      for (const raw of db
        .prepare(
          `SELECT g.id, g.task_id, g.question, g.status, g.created_at, g.resolved_at, g.resolution
            FROM decision_gates g JOIN runs r ON r.id = g.run_id
            WHERE r.home_database = 'this_database' AND r.legacy = 0`
        )
        .all()) {
        const row = gateRow.parse(raw)
        facts.push(
          decision({
            id: `decision-gate:${row.id}`,
            taskId: `task:${row.task_id}`,
            decisionType: 'question',
            status:
              row.status === 'pending' ? 'open' : row.status === 'timeout' ? 'expired' : 'resolved',
            summary: compactGatewayText(row.question, 240),
            occurredAt: time(row.created_at) ?? 0,
            sourceRevision: JSON.stringify([row.status, row.resolved_at]),
            recordedResolution: textResolution(row.resolution),
            target: { kind: 'gate', gateId: row.id }
          })
        )
      }
      for (const raw of db
        .prepare(`
        SELECT q.message_id, q.status, q.created_at, q.answer_message_id, q.answer_body, m.body, d.task_id
        FROM question_threads q
        JOIN messages m ON m.id = q.message_id AND m.to_handle = 'run:' || q.run_id
        JOIN runs r ON r.id = q.run_id AND r.home_database = 'this_database' AND r.legacy = 0
        JOIN dispatch_contexts d ON d.id = q.dispatch_id
        LEFT JOIN federated_dispatches f ON f.dispatch_id = d.id
        WHERE f.dispatch_id IS NULL AND m.delivery_contract NOT IN ('legacy_direct', 'audit_only')
      `)
        .all()) {
        const row = mailRow.parse(raw)
        facts.push(
          decision({
            id: `mail-question:${row.message_id}`,
            taskId: `task:${row.task_id}`,
            decisionType: 'question',
            status: row.status === 'pending' ? 'open' : 'resolved',
            summary: compactGatewayText(row.body, 240),
            occurredAt: time(row.created_at) ?? 0,
            sourceRevision: JSON.stringify([row.status, row.answer_message_id]),
            recordedResolution: textResolution(row.answer_body),
            target: { kind: 'mail', messageId: row.message_id }
          })
        )
      }
      for (const { approval, at, askedAt } of readHostWorkerApprovals(db)) {
        const expiresAt = time(approval.expiresAt ?? null)
        facts.push(
          decision({
            id: `worker-approval:${approval.worker.dispatchId}:${approval.approvalId}`,
            taskId: `task:${approval.worker.taskId}`,
            decisionType: 'approval',
            status:
              approval.outcome?.by === 'terminal-only' ||
              (approval.state === 'open' && approval.allowedActions.length === 0)
                ? 'unavailable'
                : approval.state === 'answered'
                  ? 'resolved'
                  : approval.state,
            summary: compactGatewayText(approval.summary.title, 240),
            occurredAt: time(askedAt) ?? 0,
            sourceRevision: JSON.stringify([approval.state, at]),
            choices: approval.allowedActions.map((action) => ({
              id: action,
              label: action === 'allow' ? 'Allow' : 'Deny'
            })),
            ...(approval.outcome?.decision
              ? {
                  recordedResolution: {
                    actor: approval.outcome.actor,
                    answer: { kind: 'choice', choiceId: approval.outcome.decision }
                  }
                }
              : {}),
            target: {
              kind: 'worker',
              dispatchId: approval.worker.dispatchId,
              promptId: approval.approvalId
            },
            ...(expiresAt === undefined ? {} : { expiresAt })
          })
        )
      }
      return facts
    })) ?? []
  )
}
