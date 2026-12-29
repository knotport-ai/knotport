// The one run a longer briefing may have: started only when the computer and the Superagent have room,
// held to a few minutes, never tried twice for one briefing, and at most twice a day on this computer.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import { goalBriefingSessionPrefix } from '../../../shared/bots/bot-internal-session'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { GoalHost } from '../goals/goal-host-reading'
import type { StoredGoalProposal } from '../goals/goal-proposal-row'
import { ARRANGE_LIMIT_MS, type GoalArrangement } from '../goals/goal-rollup-presenter'
import { runGoalReading } from '../goals/goal-run-session'
import { admitGoalTriage, goalBudgetDayStart } from '../goals/goal-triage-admission'
import { goalBriefingPrompt, readGoalBriefingReply } from './goal-briefing-triage'

export async function arrangeGoalBriefing(
  runtime: KnotportRuntimeService,
  host: Pick<GoalHost, 'reading' | 'busy'>,
  superagent: Bot,
  slot: string,
  proposals: readonly StoredGoalProposal[]
): Promise<GoalArrangement> {
  const admission = admitGoalTriage('delta', {
    ...(await host.reading(superagent)),
    busy: host.busy(superagent),
    coolingDown: false,
    // Each briefing has one run at most, so none counts against what the bot's own goals may spend.
    runsToday: { total: 0, urgent: 0 },
    lastChance: true
  })
  if (!admission.admit) {
    return 'no_room'
  }
  const sessionId = goalBriefingSessionPrefix + randomUUID()
  const run = { sessionId, botId: superagent.id, slot, startedAt: Date.now() }
  const today = {
    since: goalBudgetDayStart(run.startedAt),
    count: GOAL_LIMITS.rollupRunsPerDay
  }
  if (!(await runtime.goals.beginRollupTriage(run, today))) {
    return null
  }
  const names = new Map(runtime.bots.list().map(({ id, name }) => [id, name]))
  const end = await runGoalReading(
    runtime,
    superagent,
    {
      sessionId,
      title: 'Briefing',
      text: goalBriefingPrompt(proposals, (botId) => names.get(botId) ?? '')
    },
    ARRANGE_LIMIT_MS
  )
  const verdict = end.ok ? readGoalBriefingReply(end.message, proposals) : null
  await runtime.goals.endRollupTriage(
    sessionId,
    Date.now(),
    end.ok ? (verdict ? undefined : 'unreadable') : end.error
  )
  return verdict
}
