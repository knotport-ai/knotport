// A plan's row, each line with what it was bound to when it was drawn up.
import * as z from 'zod'
import { GOAL_PLAN_ACTIONS, type GoalPlanAction } from '../../../shared/bots/bot-goal-rollup-cards'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { jsonColumn, nullableNumber, nullableText, type Row } from './goal-store-rows'

/** One answer of a plan. It holds only while its proposal is still in that briefing, still stands for
 *  exactly those others, and its owner decided nothing else about any of them since. */
export type GoalPlanLine = {
  id: string
  botId: string
  action: GoalPlanAction
  rollupId: string
  also: string[]
  /** By proposal, its own and the others', how often it had been put off or brought back. */
  decisions: Record<string, number>
}

export type StoredGoalPlan = {
  id: string
  /** The Superagent that drew it up. */
  botId: string
  /** The chat its card is in, and what the card says. */
  sessionId: string
  summary: string | null
  lines: GoalPlanLine[]
  snoozeUntil: number | null
  createdAt: number
  expiresAt: number
  confirmedAt: number | null
  /** Of the lines it was to start, the ones nothing was started for so far. */
  unstarted: string[]
}

const PlanRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    session_id: z.string(),
    summary: nullableText,
    actions: jsonColumn(
      z.array(
        z.object({
          id: z.string(),
          botId: z.string(),
          action: z.enum(GOAL_PLAN_ACTIONS),
          rollupId: z.string(),
          also: z.array(z.string()),
          decisions: z.record(z.string(), z.number())
        })
      )
    ),
    snooze_until: nullableNumber,
    created_at: z.number(),
    expires_at: z.number(),
    confirmed_at: nullableNumber,
    // Absent where a gateway reads the file before the host brought it up to date.
    unstarted: jsonColumn(z.array(z.string())).nullish()
  })
)

export function planOf(row: Row): StoredGoalPlan[] {
  const { data } = PlanRow.safeParse(row)
  return data
    ? [
        {
          id: data.id,
          botId: data.bot_id,
          sessionId: data.session_id,
          summary: data.summary,
          lines: data.actions,
          snoozeUntil: data.snooze_until,
          createdAt: data.created_at,
          expiresAt: data.expires_at,
          confirmedAt: data.confirmed_at,
          unstarted: data.unstarted ?? []
        }
      ]
    : []
}
