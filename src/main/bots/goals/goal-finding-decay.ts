// How findings leave: weak ones in a week, others in two, and the weakest first when a bot holds too
// many. Evidence of an open proposal always stays.
import type SyncDatabase from '../../sqlite/sync-database'
import { GOAL_LIMITS, GOAL_TIMES } from '../../../shared/bots/bot-goals'

/** Below this a finding is weak: it decays in half the time. */
export const WEAK_FINDING_WEIGHT = 1

const PURGE_BATCH = 500

/** Proposals whose evidence must not be archived from under them. */
const HELD_EVIDENCE = `SELECT e.finding_id FROM goal_proposal_evidence e
  JOIN goal_proposals p ON p.id = e.proposal_id
  WHERE p.state IN ('candidate','queued','presented','accepted')`

/** Archives findings nothing has repeated lately and drops ones archived long ago; evidence of an
 *  open proposal stays. */
export function decayGoalFindings(
  db: SyncDatabase,
  now: number
): { archived: number; purged: number } {
  const archived = db
    .prepare(
      `UPDATE goal_findings SET state = 'archived', archived_at = ?
            WHERE state = 'live'
              AND last_reinforced_at < CASE WHEN weight < ? THEN ? ELSE ? END
              AND id NOT IN (${HELD_EVIDENCE})`
    )
    .run(now, WEAK_FINDING_WEIGHT, now - GOAL_TIMES.weakFinding, now - GOAL_TIMES.finding)
  const purged = db
    .prepare(
      `DELETE FROM goal_findings WHERE id IN (
             SELECT id FROM goal_findings
              WHERE state = 'archived' AND archived_at < ? AND id NOT IN (${HELD_EVIDENCE})
              ORDER BY archived_at LIMIT ${PURGE_BATCH})`
    )
    .run(now - GOAL_TIMES.archivedFinding)
  db.exec(
    `DELETE FROM goal_clusters WHERE id IN (
           SELECT c.id FROM goal_clusters c
            WHERE NOT EXISTS (SELECT 1 FROM goal_findings f WHERE f.cluster_id = c.id)
              AND NOT EXISTS (SELECT 1 FROM goal_proposals p WHERE p.cluster_id = c.id)
            LIMIT ${PURGE_BATCH})`
  )
  return { archived: Number(archived.changes), purged: Number(purged.changes) }
}

/** Past the cap the weakest and oldest are archived first. */
export function enforceLiveFindingCap(db: SyncDatabase, botId: string, now: number): void {
  const live = db
    .prepare("SELECT COUNT(*) AS count FROM goal_findings WHERE bot_id = ? AND state = 'live'")
    .get(botId)
  const over = Number(live?.count ?? 0) - GOAL_LIMITS.liveFindings
  if (over <= 0) {
    return
  }
  db.prepare(
    `UPDATE goal_findings SET state = 'archived', archived_at = ? WHERE id IN (
           SELECT id FROM goal_findings
            WHERE bot_id = ? AND state = 'live' AND id NOT IN (${HELD_EVIDENCE})
            ORDER BY weight, last_reinforced_at, id LIMIT ?)`
  ).run(now, botId, over)
}
