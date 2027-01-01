// The quiet hours the owner set for each bot, on its goals, at hand while an alert is on its way.
import type SyncDatabase from '../sqlite/sync-database'
import type { QuietHours } from '../../shared/attention/attention-router'
import { ownQuietUntil } from '../../shared/attention/quiet-hours'

export type GoalQuietHours = { botId: string; quiet: QuietHours | null }

/** Each active goal's own hours. Runs in the bots DB worker. */
export function readGoalQuietHours(goals: SyncDatabase): GoalQuietHours[] {
  return goals
    .prepare(
      `SELECT bot_id, json_extract(cadence, '$.quiet.from') AS starts,
          json_extract(cadence, '$.quiet.to') AS ends
         FROM goals WHERE status = 'active'`
    )
    .all()
    .map(({ bot_id, starts, ends }) => ({
      botId: String(bot_id),
      quiet:
        typeof starts === 'string' && typeof ends === 'string' ? { from: starts, to: ends } : null
    }))
}

export class BotQuietHours {
  private readonly byBot = new Map<string, (QuietHours | null)[]>()

  constructor(goals: readonly GoalQuietHours[] = []) {
    for (const { botId, quiet } of goals) {
      this.byBot.set(botId, [...(this.byBot.get(botId) ?? []), quiet])
    }
  }

  /** Until when this bot keeps to them, if it does at that moment. */
  until(botId: string | undefined, at: number, timeZone: string): number | null {
    return ownQuietUntil(this.byBot.get(botId ?? '') ?? [], at, timeZone)
  }
}
