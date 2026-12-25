// The record of triage runs, which budgets read, and of digests, each sent once per slot.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'

export type GoalTriageTrigger = 'delta' | 'urgent' | 'manual' | 'suggestions'

export type GoalTriageRunCounts = { total: number; urgent: number }

export class GoalRuns {
  constructor(private readonly db: SyncDatabase) {}

  begin(run: {
    sessionId: string
    botId: string
    trigger: GoalTriageTrigger
    startedAt: number
    findingsIn: number
  }): void {
    this.db
      .prepare(
        `INSERT INTO goal_triage_runs (session_id, bot_id, trigger, started_at, findings_in)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(run.sessionId, run.botId, run.trigger, run.startedAt, run.findingsIn)
  }

  end(sessionId: string, now: number, error?: string): void {
    this.db
      .prepare(
        'UPDATE goal_triage_runs SET ended_at = ?, error = ? WHERE session_id = ? AND ended_at IS NULL'
      )
      .run(now, error ?? null, sessionId)
  }

  /** Urgent runs have a budget of their own, so they are not in the total. */
  since(botId: string, since: number): GoalTriageRunCounts {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(trigger <> 'urgent'), 0) AS total,
           COALESCE(SUM(trigger = 'urgent'), 0) AS urgent
         FROM goal_triage_runs WHERE bot_id = ? AND started_at >= ?`
      )
      .get(botId, since)
    return { total: Number(row?.total ?? 0), urgent: Number(row?.urgent ?? 0) }
  }

  /** Runs and drafts a restart cut off: neither can end by itself any more. */
  closeAbandoned(now: number): { runs: number; proposals: string[] } {
    const runs = this.db
      .prepare(
        "UPDATE goal_triage_runs SET ended_at = ?, error = 'interrupted' WHERE ended_at IS NULL"
      )
      .run(now)
    const proposals = this.db
      .prepare("SELECT id FROM goal_proposals WHERE prep_state = 'running'")
      .all()
      .map((row) => String(row.id))
    return { runs: Number(runs.changes), proposals }
  }

  /** The slot's digest, made at most once: a restart gets the same one back. */
  claimDigest(
    botId: string,
    slot: string,
    now: number
  ): { id: string; created: boolean; delivered: boolean } {
    const id = `d_${randomUUID()}`
    this.db
      .prepare(
        `INSERT INTO goal_digests (id, bot_id, slot, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (bot_id, slot) DO NOTHING`
      )
      .run(id, botId, slot, now)
    const row = this.db
      .prepare('SELECT id, delivered_at FROM goal_digests WHERE bot_id = ? AND slot = ?')
      .get(botId, slot)
    return { id: String(row?.id), created: row?.id === id, delivered: row?.delivered_at != null }
  }

  /** The slot's digest was begun, whether or not it had anything to say. */
  digestBegun(botId: string, slot: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS found FROM goal_digests WHERE bot_id = ? AND slot = ?')
        .get(botId, slot) !== undefined
    )
  }

  digestDelivered(id: string, now: number): void {
    this.db
      .prepare('UPDATE goal_digests SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL')
      .run(now, id)
  }

  autoHandled(botId: string): { title: string }[] {
    return this.db
      .prepare(
        `SELECT p.title FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
          WHERE g.bot_id = ? AND p.state = 'done' AND p.auto_action IS NOT NULL
            AND p.resolved_at > COALESCE((SELECT MAX(delivered_at) FROM goal_digests
              WHERE bot_id = ? AND slot NOT LIKE 'urgent:%'), 0)
          ORDER BY p.resolved_at LIMIT 50`
      )
      .all(botId, botId)
      .map((row) => ({ title: String(row.title) }))
  }
}
