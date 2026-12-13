import { access } from 'node:fs/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { GatewayAttention } from '../../../shared/gateway/gateway-v1'
import type { TaskStatus } from '../orchestration/db/orchestration-records'
import { readHostWorkerApprovals } from '../orchestration/crew/crew-query'
import { exposeUtcTimestamp } from '../orchestration/db/utc-timestamp'
import { itemRecordOf } from '../../bots/bot-items-rows'
import Database from '../../sqlite/sync-database'
import type { GatewayFact } from './gateway-shadow-store'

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
    created_at: z.string(),
    resolved_at: z.string().nullable()
  })
)

const botWorkRow = lazyZodSchema(() => z.object({ task_id: z.string(), bot_id: z.string() }))

function compactGatewayText(value: string, maxLength: number): string {
  return sliceAtCodeUnitLimit(
    value
      .replaceAll(/\p{Cc}+/gu, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim(),
    maxLength
  )
}

function time(value: string | null): number | undefined {
  const result = Date.parse(exposeUtcTimestamp(value) ?? '')
  return Number.isFinite(result) && result >= 0 ? result : undefined
}

function decision(
  value: Omit<Extract<GatewayAttention, { kind: 'decision' }>, 'kind'>
): GatewayFact {
  return { kind: 'attention', attention: { kind: 'decision', ...value } }
}

async function readDatabase<T>(path: string, read: (db: Database) => T): Promise<T | null> {
  try {
    await access(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  const db = new Database(path, { readonly: true, fileMustExist: true, timeout: 0 })
  try {
    db.exec('BEGIN')
    return read(db)
  } finally {
    db.close()
  }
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
          'SELECT id, task_id, question, status, created_at, resolved_at FROM decision_gates'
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
            sourceRevision: JSON.stringify([row.status, row.resolved_at])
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
            status: approval.state === 'answered' ? 'resolved' : approval.state,
            summary: compactGatewayText(approval.summary.title, 240),
            occurredAt: time(askedAt) ?? 0,
            sourceRevision: JSON.stringify([approval.state, at]),
            ...(expiresAt === undefined ? {} : { expiresAt })
          })
        )
      }
      return facts
    })) ?? []
  )
}

const itemStatuses = {
  planned: 'pending',
  working: 'running',
  waiting: 'blocked',
  needs_you: 'blocked',
  done: 'completed',
  canceled: 'cancelled'
} as const

export async function readGatewayBotItems(path: string, now: number): Promise<GatewayFact[]> {
  return (
    (await readDatabase(path, (db) =>
      db
        .prepare(`SELECT i.*, attention.id AS attention_id, attention.created_at AS attention_at
          FROM items i
          LEFT JOIN item_events attention ON attention.id = CASE WHEN i.status = 'needs_you' THEN
            COALESCE(i.question_event, (
              SELECT e.id FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'status'
                AND json_valid(e.data) AND json_extract(e.data, '$.to') = 'needs_you'
              ORDER BY e.id DESC LIMIT 1
            )) END
          WHERE i.acts_for_accounts IS NULL`)
        .all()
        .flatMap((raw) => {
          const item = itemRecordOf(raw)
          const id = `bot-item:${item.uid}`
          const title = compactGatewayText(item.title, 160)
          const facts: GatewayFact[] = [
            {
              kind: 'task',
              task: {
                id,
                title,
                status: itemStatuses[item.status],
                botId: item.ownerBotId,
                createdAt: item.createdAt,
                ...(item.closedAt === null ? {} : { completedAt: item.closedAt })
              }
            }
          ]
          if (item.status === 'needs_you') {
            facts.push(
              decision({
                id: `bot-item-attention:${item.uid}:${String(raw.attention_id ?? 'created')}`,
                taskId: id,
                decisionType: 'needsYou',
                status: item.snoozedUntil !== null && item.snoozedUntil > now ? 'snoozed' : 'open',
                summary: title,
                occurredAt: Number(raw.attention_at ?? item.createdAt),
                sourceRevision: String(item.version)
              })
            )
          }
          return facts
        })
    )) ?? []
  )
}
