// What a phone is told of a plan its owner has not confirmed: one entry that waits on them and opens
// the chat the card is in. It is confirmed there, where every line of it can be read, so nothing here
// takes an answer. It leaves once the plan is confirmed, runs out or can no longer be confirmed.
import { planOf, type StoredGoalPlan } from '../../bots/goals/goal-plan-row'
import { goalPlanReading } from '../../bots/goals/goal-plan-standing'
import { GoalProposalLifecycle } from '../../bots/goals/goal-proposal-lifecycle'
import { compactGatewayText } from './gateway-compact-text'
import type SyncDatabase from '../../sqlite/sync-database'
import type { GatewayFact } from './gateway-shadow-facts'
import { readGatewaySourceDatabase } from './gateway-source-database'

const TITLE = 'Confirm these answers'
/** Plans a phone is told of, the newest that can still be confirmed. */
const PLANS_LISTED = 20

/** Only what a Confirm would still take is counted, so one that can't be confirmed hides no other. */
function confirmablePlans(db: SyncDatabase, now: number): StoredGoalPlan[] {
  const proposals = new GoalProposalLifecycle(db, (write) => write())
  const listed: StoredGoalPlan[] = []
  const kept = db
    .prepare(
      `SELECT * FROM goal_plans WHERE delivered_at IS NOT NULL AND confirmed_at IS NULL
         AND expires_at > ? ORDER BY created_at DESC, id`
    )
    .all(now)
    .flatMap(planOf)
  for (const plan of kept) {
    if (listed.length === PLANS_LISTED) {
      break
    }
    const { standing, moving } = goalPlanReading(proposals, plan, now)
    if (standing === 'waiting' && !moving) {
      listed.push(plan)
    }
  }
  return listed
}

export async function readGoalPlans(path: string, now: number): Promise<GatewayFact[]> {
  const plans = await readGatewaySourceDatabase(path, (db): StoredGoalPlan[] => {
    // A file the host has not opened since its update has no plans yet.
    if (
      !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'goal_plans'").get()
    ) {
      return []
    }
    return confirmablePlans(db, now)
  })
  return (plans ?? []).flatMap(({ id, botId, sessionId, summary, createdAt, expiresAt }) => {
    const taskId = `goal-plan:${id}`
    return [
      {
        kind: 'task' as const,
        task: {
          id: taskId,
          title: TITLE,
          status: 'blocked' as const,
          createdAt,
          botId,
          conversationId: sessionId
        }
      },
      {
        kind: 'attention' as const,
        attention: {
          kind: 'decision' as const,
          id: `goal-plan-confirm:${id}`,
          taskId,
          decisionType: 'needsYou' as const,
          conversationId: sessionId,
          status: 'open' as const,
          summary: compactGatewayText(summary ?? '', 240) || TITLE,
          occurredAt: createdAt,
          expiresAt,
          sourceRevision: id
        }
      }
    ]
  })
}
