// What happens to a proposal once drafted: prepared, presented, answered or ended. Each change is one
// write that names the state it leaves, so doing it twice changes nothing.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { GOAL_TIMES, type BlastRadius } from '../../../shared/bots/bot-goals'
import { proposalOf, type StoredGoalProposal } from './goal-proposal-row'

const PREPARED_TEXT_CHARS = 8000
export const OPEN_PROPOSALS = "('candidate','queued','presented')"
export const SELECT_PROPOSALS = `SELECT p.*, g.bot_id,
    (SELECT COUNT(*) FROM goal_proposal_evidence e WHERE e.proposal_id = p.id) AS evidence_count
  FROM goal_proposals p JOIN goals g ON g.id = p.goal_id`

export class GoalProposalLifecycle {
  constructor(
    protected readonly db: SyncDatabase,
    protected readonly transaction: <T>(write: () => T) => T
  ) {}

  get(id: string): StoredGoalProposal | null {
    return (
      this.db.prepare(`${SELECT_PROPOSALS} WHERE p.id = ?`).all(id).flatMap(proposalOf)[0] ?? null
    )
  }

  /** The queued proposals a digest may bring, best first: none whose draft is still being made. */
  readyForDigest(botId: string): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE g.bot_id = ? AND g.status = 'active' AND p.state = 'queued'
           AND p.auto_action IS NULL AND p.digest_id IS NULL
           AND COALESCE(p.prep_state, '') <> 'running'
         ORDER BY p.rank DESC, p.created_at, p.id LIMIT 100`
      )
      .all(botId)
      .flatMap(proposalOf)
  }

  /** The move an urgent candidate's review decides: into the digest queue. */
  toDigest(id: string): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET state = 'queued', urgency = 'digest', expires_at = NULL
          WHERE id = ? AND state = 'candidate'`
      )
      .run(id)
  }

  /** Reserves the item that will carry it before that item exists, so a crash between the two
   *  files finishes the same item instead of making another. Whether it alerts is settled here too. */
  reserve(id: string, digestId: string, alerts = false): StoredGoalProposal | null {
    this.db
      .prepare(
        `UPDATE goal_proposals SET digest_id = ?, item_uid = COALESCE(item_uid, ?), alerts = ?
          WHERE id = ? AND state IN ('candidate','queued') AND digest_id IS NULL`
      )
      .run(digestId, randomUUID(), alerts ? 1 : 0, id)
    return this.get(id)
  }

  /** The proposals these items carry. */
  ofItems(itemUids: readonly string[]): StoredGoalProposal[] {
    return this.db
      .prepare(`${SELECT_PROPOSALS} WHERE p.item_uid IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(itemUids))
      .flatMap(proposalOf)
  }

  /** Ended ones whose worktree still stands. */
  withStaleWorktree(): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.worktree_id IS NOT NULL AND (p.state IN ('declined','expired','withdrawn')
           OR (g.status = 'archived' AND p.state NOT IN ('accepted','done')))`
      )
      .all()
      .flatMap(proposalOf)
  }

  /** Reserved but never presented: a restart came between. */
  unfinished(botId: string): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE g.bot_id = ? AND p.state IN ('candidate','queued')
           AND p.digest_id IS NOT NULL AND p.presented_at IS NULL ORDER BY p.rank DESC, p.id`
      )
      .all(botId)
      .flatMap(proposalOf)
  }

  presented(id: string, now: number): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET state = 'presented', presented_at = ?
          WHERE id = ? AND state IN ('candidate','queued')`
      )
      .run(now, id)
  }

  /** Ends an open proposal once. False when another client, or its item, already did. */
  resolve(
    id: string,
    to: 'accepted' | 'declined' | 'expired' | 'withdrawn' | 'done',
    now: number
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = ?, resolved_at = ? WHERE id = ? AND state IN ${OPEN_PROPOSALS}`
        )
        .run(to, now, id).changes > 0
    )
  }

  /** An accepted proposal whose item closed as done. */
  complete(id: string): void {
    this.db
      .prepare("UPDATE goal_proposals SET state = 'done' WHERE id = ? AND state = 'accepted'")
      .run(id)
  }

  urgentPresentedSince(goalId: string, since: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM goal_proposals
          WHERE goal_id = ? AND urgency = 'urgent' AND presented_at >= ?`
      )
      .get(goalId, since)
    return Number(row?.count ?? 0)
  }

  /** Ends proposals nobody took up in time, and turns stale urgent ones into digest ones. Returns
   *  the ended ones, whose items and worktrees the caller lets go. */
  expire(now: number): StoredGoalProposal[] {
    return this.transaction(() => {
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = 'queued', urgency = 'digest', expires_at = NULL
            WHERE state = 'candidate' AND digest_id IS NULL AND expires_at <= ?`
        )
        .run(now)
      const ended = this.db
        .prepare(
          `${SELECT_PROPOSALS} WHERE (p.state = 'queued' AND p.digest_id IS NULL AND p.created_at < ?
               AND COALESCE(p.prep_state, '') <> 'running')
             OR (p.state = 'presented' AND p.presented_at < ?)`
        )
        .all(now - GOAL_TIMES.queuedProposal, now - GOAL_TIMES.presentedProposal)
        .flatMap(proposalOf)
      ended.forEach((proposal) => this.resolve(proposal.id, 'expired', now))
      return ended
    })
  }

  /** The bot's one prep slot: false while another draft of its is being made. */
  startPrep(id: string, dispatchId: string): boolean {
    return this.transaction(() => {
      const busy = this.db
        .prepare(
          `SELECT 1 AS busy FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
            WHERE p.prep_state = 'running'
              AND g.bot_id = (SELECT g2.bot_id FROM goal_proposals p2
                JOIN goals g2 ON g2.id = p2.goal_id WHERE p2.id = ?)`
        )
        .get(id)
      if (busy) {
        return false
      }
      return (
        this.db
          .prepare(
            `UPDATE goal_proposals SET prep_state = 'running', dispatch_id = ?,
               prep_attempts = prep_attempts + 1
              WHERE id = ? AND state = 'queued' AND digest_id IS NULL AND prep_attempts < 2
                AND prep_state IS NULL`
          )
          .run(dispatchId, id).changes > 0
      )
    })
  }

  /** The worktree a running draft is made in, kept at once so a restart can still remove it. */
  prepIn(id: string, worktreeId: string): void {
    this.db
      .prepare("UPDATE goal_proposals SET worktree_id = ? WHERE id = ? AND prep_state = 'running'")
      .run(worktreeId, id)
  }

  finishPrep(id: string, made: { blastRadius: BlastRadius; text: string; prUrl?: string }): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET prep_state = 'ready', blast_radius = ?, prepared_text = ?,
           pr_url = ?, prep_failure = NULL WHERE id = ? AND prep_state = 'running'`
      )
      .run(
        JSON.stringify(made.blastRadius),
        redactSecretLike(made.text).slice(0, PREPARED_TEXT_CHARS),
        made.prUrl ?? null,
        id
      )
  }

  /** The first failure frees it for one more try; the second leaves it a plain suggestion that
   *  says why there is no draft. */
  failPrep(id: string, reason: string, mayRetry = true): 'retry' | 'suggest' | null {
    return this.transaction(() => {
      const proposal = this.get(id)
      if (proposal?.prepState !== 'running') {
        return null
      }
      const retry = mayRetry && proposal.prepAttempts < 2
      this.db
        .prepare(
          `UPDATE goal_proposals SET prep_state = ?, prep_failure = ?, dispatch_id = NULL,
             worktree_id = NULL, action_kind = CASE WHEN ? THEN action_kind ELSE 'suggest' END,
             auto_action = CASE WHEN ? THEN auto_action ELSE NULL END WHERE id = ?`
        )
        .run(retry ? null : 'failed', reason.slice(0, 200), retry ? 1 : 0, retry ? 1 : 0, id)
      return retry ? 'retry' : 'suggest'
    })
  }

  clearWorktree(id: string): void {
    this.db.prepare('UPDATE goal_proposals SET worktree_id = NULL WHERE id = ?').run(id)
  }
}
