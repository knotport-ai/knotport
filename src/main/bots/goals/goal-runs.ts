// The record of triage runs, which budgets read, and of digests, each sent once per slot.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'

export type GoalTriageTrigger = 'delta' | 'urgent' | 'manual' | 'suggestions'

export type GoalTriageRunCounts = { total: number; urgent: number }

/** How a bot's runs have gone lately, for when the next may start. */
export type GoalTriageRecord = {
  /** When findings were last read to the end; null before the first time. */
  lastReadAt: number | null
  /** Runs that failed in a row since one last ended well. */
  failures: number
  lastFailedAt: number | null
}

/** A digest or urgent slot that was begun and never went out. */
export type UnsentGoalDigest = { id: string; slot: string }

/** A restart cut it off: it says nothing about the model, so it is no failure. */
const INTERRUPTED = 'interrupted'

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

  /** What counts against the day: urgent runs have a budget of their own, so they are not in the
   *  total, and a failed one spends neither. */
  since(botId: string, since: number): GoalTriageRunCounts {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(trigger <> 'urgent'), 0) AS total,
           COALESCE(SUM(trigger = 'urgent'), 0) AS urgent
         FROM goal_triage_runs WHERE bot_id = ? AND started_at >= ?
           AND (error IS NULL OR error = '${INTERRUPTED}')`
      )
      .get(botId, since)
    return { total: Number(row?.total ?? 0), urgent: Number(row?.urgent ?? 0) }
  }

  record(botId: string): GoalTriageRecord {
    const row = this.db
      .prepare(
        `WITH runs AS (SELECT rowid AS n, * FROM goal_triage_runs WHERE bot_id = ?),
           well AS (SELECT * FROM runs WHERE ended_at IS NOT NULL AND error IS NULL)
         SELECT (SELECT MAX(started_at) FROM well WHERE trigger <> 'suggestions') AS read_at,
           COUNT(*) AS failures, MAX(ended_at) AS failed_at
         FROM runs WHERE error <> '${INTERRUPTED}' AND n > COALESCE((SELECT MAX(n) FROM well), 0)`
      )
      .get(botId)
    const time = (value: unknown): number | null => (value == null ? null : Number(value))
    return {
      lastReadAt: time(row?.read_at),
      failures: Number(row?.failures ?? 0),
      lastFailedAt: time(row?.failed_at)
    }
  }

  /** Runs and drafts a restart cut off: neither can end by itself any more. */
  closeAbandoned(now: number): { runs: number; proposals: string[] } {
    const runs = this.db
      .prepare(
        `UPDATE goal_triage_runs SET ended_at = ?, error = '${INTERRUPTED}' WHERE ended_at IS NULL`
      )
      .run(now)
    this.db
      .prepare(
        `UPDATE goal_rollup_triages SET ended_at = ?, error = '${INTERRUPTED}' WHERE ended_at IS NULL`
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

  /** Begun and never sent: a restart came between. One that never got a proposal is let go, so its
   *  slot is free again. */
  unsentDigests(botId: string): UnsentGoalDigest[] {
    this.db
      .prepare(
        `DELETE FROM goal_digests WHERE bot_id = ? AND delivered_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM goal_proposals p WHERE p.digest_id = goal_digests.id)`
      )
      .run(botId)
    return this.db
      .prepare(
        `SELECT id, slot FROM goal_digests WHERE bot_id = ? AND delivered_at IS NULL
         ORDER BY created_at, id`
      )
      .all(botId)
      .map((row) => ({ id: String(row.id), slot: String(row.slot) }))
  }

  /** Bots with one begun and never sent. */
  botsWithUnsentDigests(): string[] {
    return this.db
      .prepare('SELECT DISTINCT bot_id FROM goal_digests WHERE delivered_at IS NULL ORDER BY 1')
      .all()
      .map((row) => String(row.bot_id))
  }

  /** The slot's digest was begun. */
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
