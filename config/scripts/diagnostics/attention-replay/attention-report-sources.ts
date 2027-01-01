// What only the offline report reads: it takes longer than the app may, or says nothing of the owner's
// own hours. Times and counts, as everywhere the rhythm is read.
import type { PastAlert } from '../../../../src/shared/attention/attention-replay'
import { BLOCKING_OF } from '../../../../src/shared/attention/attention-router'
import type { AlertSpan } from '../../../../src/main/attention/alert-history'
import { readSource } from '../../../../src/main/attention/rhythm-sources'

/** Turns an agent finished in a chat its owner types in. This reads the whole journal, which is too
 *  much for the app to do while it runs. */
export function readFinishedTurns(journal: string, { since, until }: AlertSpan): PastAlert[] {
  return (
    readSource(journal, (db) =>
      db
        .prepare(
          `SELECT CAST(turn_completed_at AS INTEGER) AS at FROM journal_items AS turn
            WHERE kind = 'turn' AND root = 1 AND hidden = 0
              AND turn_completed_at >= ? AND turn_completed_at < ?
              AND EXISTS (SELECT 1 FROM journal_submission_attempts AS typed
                WHERE typed.session_id = turn.session_id AND typed.admitted_personal = 1)
            ORDER BY turn_completed_at`
        )
        .all(since, until)
        .map((row) => ({
          at: Number(row.at),
          category: 'updates' as const,
          blocking: BLOCKING_OF.updates
        }))
    ) ?? []
  )
}

/** How long decisions waited between agents: how many were made, and the middle wait. Agents answer
 *  each other there, so it says nothing of the owner's hours, only of what a held decision costs. */
export function readDecisionWaits(
  orchestration: string,
  { since, until }: AlertSpan
): { decisions: number; medianMs: number | null; escalations: number } {
  // These columns are UTC without saying so, which only SQLite itself reads right.
  const ms = (column: string): string => `CAST(strftime('%s', ${column}) AS INTEGER) * 1000`
  return (
    readSource(orchestration, (db) => {
      const waits = db
        .prepare(
          `SELECT ${ms('resolved_at')} - ${ms('created_at')} AS wait FROM decision_gates
            WHERE status = 'resolved' AND ${ms('created_at')} BETWEEN ? AND ? - 1 ORDER BY wait`
        )
        .all(since, until)
        .map((row) => Number(row.wait))
      const escalated = db
        .prepare(
          `SELECT COUNT(*) AS count FROM messages
            WHERE type = 'escalation' AND ${ms('created_at')} BETWEEN ? AND ? - 1`
        )
        .get(since, until)
      return {
        decisions: waits.length,
        medianMs: waits[Math.floor(waits.length / 2)] ?? null,
        escalations: Number(escalated?.count ?? 0)
      }
    }) ?? { decisions: 0, medianMs: null, escalations: 0 }
  )
}
