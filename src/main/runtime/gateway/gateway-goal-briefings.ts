// What a phone is told of the Superagent's briefings. Their proposals have no item to stand for them,
// so each briefing is one entry that opens its chat, there while anything on it waits.
import * as z from 'zod'
import { goalRollupText, GoalRollupCardSchema } from '../../../shared/bots/bot-goal-rollup-cards'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { compactGatewayText } from './gateway-compact-text'
import type { GatewayFact } from './gateway-shadow-facts'
import { readGatewaySourceDatabase } from './gateway-source-database'

const TITLES = {
  morning: 'Morning briefing',
  afternoon: 'Afternoon briefing',
  urgent: 'Sooner than the briefing'
} as const

const BriefingRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    session_id: z.string().nullable(),
    alerts: z.number(),
    created_at: z.number(),
    card: z.string().transform((text, context) => {
      try {
        return GoalRollupCardSchema.parse(JSON.parse(text))
      } catch {
        context.addIssue({ code: 'custom', message: 'unreadable_card' })
        return z.NEVER
      }
    })
  })
)

export async function readGoalBriefings(path: string, now: number): Promise<GatewayFact[]> {
  const rows = await readGatewaySourceDatabase(path, (db) =>
    // A file the host has not opened since its update has no briefings yet.
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'goal_rollups'").get()
      ? db
          .prepare(
            `SELECT r.id, r.bot_id, r.session_id, r.alerts, r.created_at, r.card FROM goal_rollups r
              WHERE r.delivered_at IS NOT NULL AND EXISTS (SELECT 1 FROM goal_proposals p
                JOIN goals g ON g.id = p.goal_id
                WHERE p.rollup_id = r.id AND p.state = 'presented' AND g.status <> 'archived'
                  AND (p.snoozed_until IS NULL OR p.snoozed_until <= ?))
              ORDER BY r.created_at DESC LIMIT 50`
          )
          .all(now)
      : []
  )
  return (rows ?? []).flatMap((raw): GatewayFact[] => {
    const { data: row } = BriefingRow.safeParse(raw)
    if (!row) {
      return []
    }
    const taskId = `goal-briefing:${row.id}`
    const occurredAt = row.created_at
    return [
      {
        kind: 'task',
        task: {
          id: taskId,
          title: TITLES[row.card.briefing],
          status: 'completed',
          createdAt: occurredAt,
          completedAt: occurredAt,
          botId: row.bot_id,
          ...(row.session_id === null ? {} : { conversationId: row.session_id })
        }
      },
      {
        kind: 'attention',
        attention: {
          kind: 'information',
          id: `goal-briefing-news:${row.id}`,
          taskId,
          outcome: 'completed',
          summary: compactGatewayText(goalRollupText(row.card), 240),
          occurredAt
        },
        ...(row.alerts === 1 ? {} : { alert: false as const })
      }
    ]
  })
}
