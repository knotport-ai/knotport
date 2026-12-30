// What all bots of this computer together spent today: the runs that arrange briefings, and urgent
// cards. Whichever bot shows them, the day has one budget. Every call is part of its caller's write.
import type SyncDatabase from '../../sqlite/sync-database'

export type GoalHostExpense = 'briefing_run' | 'urgent_card'
/** At most `count` since the day began. */
export type GoalHostBudget = { since: number; count: number }

const KEPT_MS = 7 * 24 * 60 * 60 * 1000

export class GoalHostSpending {
  constructor(private readonly db: SyncDatabase) {}

  /** Whether the day has one left for `ref`; `paid` once that very thing was counted. */
  roomFor(
    kind: GoalHostExpense,
    ref: string,
    { since, count }: GoalHostBudget
  ): 'room' | 'paid' | 'spent' {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(at >= ?), 0) AS today, COALESCE(SUM(ref = ?), 0) AS paid
           FROM goal_host_spending WHERE kind = ?`
      )
      .get(since, ref, kind)
    if (Number(row?.paid ?? 0) > 0) {
      return 'paid'
    }
    return Number(row?.today ?? 0) < count ? 'room' : 'spent'
  }

  record(kind: GoalHostExpense, ref: string, now: number): void {
    this.db
      .prepare(
        'INSERT INTO goal_host_spending (kind, ref, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
      )
      .run(kind, ref, now)
  }

  forgetOld(now: number): void {
    this.db.prepare('DELETE FROM goal_host_spending WHERE at < ?').run(now - KEPT_MS)
  }
}
