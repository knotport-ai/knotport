// What happens to a proposal once drafted: prepared, presented, answered or ended. Each change is one
// write that names the state it leaves, so doing it twice changes nothing.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { GOAL_TIMES, type BlastRadius } from '../../../shared/bots/bot-goals'
import {
  proposalOf,
  SELECT_PROPOSALS,
  type GoalStartAnswer,
  type StoredGoalProposal
} from './goal-proposal-row'
import { onePieceWith } from './goal-same-work'

const PREPARED_TEXT_CHARS = 8000
export const OPEN_PROPOSALS = "('candidate','queued','presented')"
/** More starts than are ever counted. */
export const STARTS_AFTER_ANY = Number.MAX_SAFE_INTEGER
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

  /** Gives back what was reserved for one no item was made for, so a later digest may bring it. */
  release(id: string): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET digest_id = NULL, item_uid = NULL, alerts = 0
          WHERE id = ? AND state IN ('candidate','queued') AND presented_at IS NULL`
      )
      .run(id)
  }

  /** The proposals these items carry. */
  ofItems(itemUids: readonly string[]): StoredGoalProposal[] {
    return this.db
      .prepare(`${SELECT_PROPOSALS} WHERE p.item_uid IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(itemUids))
      .flatMap(proposalOf)
  }

  /** The proposal an item asks its owner about, or asked before something took it from there. */
  askedOn(itemUid: string): StoredGoalProposal | null {
    return (
      this.db
        .prepare(
          `${SELECT_PROPOSALS} WHERE p.item_uid = ?1 OR p.retired_item_uid = ?1
             ORDER BY p.item_uid IS ?1 DESC, p.created_at DESC, p.id LIMIT 1`
        )
        .all(itemUid)
        .flatMap(proposalOf)[0] ?? null
    )
  }

  /** Which of these items are, or were, a proposal's own. */
  itemsOfProposals(itemUids: readonly string[]): string[] {
    return this.db
      .prepare(
        `SELECT value AS uid FROM json_each(?) WHERE EXISTS
             (SELECT 1 FROM goal_proposals WHERE item_uid = value)
           OR EXISTS (SELECT 1 FROM goal_proposals WHERE retired_item_uid = value)`
      )
      .all(JSON.stringify(itemUids))
      .map((row) => String(row.uid))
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
        `${SELECT_PROPOSALS} WHERE g.bot_id = ? AND g.status <> 'archived'
           AND p.state IN ('candidate','queued') AND p.digest_id IS NOT NULL AND p.presented_at IS NULL
         ORDER BY p.rank DESC, p.id`
      )
      .all(botId)
      .flatMap(proposalOf)
  }

  /** False when it ended before its item was there, so that item asks for nothing any more. */
  presented(id: string, now: number): boolean {
    return (
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = 'presented', presented_at = ?
            WHERE id = ? AND state IN ('candidate','queued')`
        )
        .run(now, id).changes > 0
    )
  }

  /** Ends what goals that ended still had open: of one goal, or of all of them. The item that asked
   *  for one is owed its close. A draft being made keeps its row until its run is over. */
  endWithGoals(now: number, goalId: string | null = null): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET state = 'withdrawn', resolved_at = ?, merged_into = NULL,
           retire_owed = CASE WHEN item_uid IS NULL THEN retire_owed ELSE 1 END,
           retired_item_uid = COALESCE(item_uid, retired_item_uid), item_uid = NULL
          WHERE state IN ${OPEN_PROPOSALS}
            AND (state = 'presented' OR COALESCE(prep_state, '') <> 'running')
            AND goal_id IN (SELECT id FROM goals WHERE status = 'archived' AND id = COALESCE(?, id))`
      )
      .run(now, goalId)
  }

  /** Ends an open proposal once. False when another client, or its item, already did. */
  resolve(
    id: string,
    to: 'accepted' | 'declined' | 'expired' | 'withdrawn' | 'done',
    now: number
  ): boolean {
    const ended =
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = ?, resolved_at = ?,
             merged_into = CASE WHEN ? = 'withdrawn' THEN NULL ELSE merged_into END
            WHERE id = ? AND state IN ${OPEN_PROPOSALS}`
        )
        .run(to, now, to, id).changes > 0
    if (ended && to === 'accepted') {
      this.countStart(id)
    }
    return ended
  }

  /** Takes the next number of the count of starts, in the write that starts it or that says its item is
   *  there. Whoever read the open items before that number knows they can't show it. */
  countStart(id: string): void {
    const clock = this.db.prepare('UPDATE goal_start_clock SET seq = seq + 1 RETURNING seq').get()
    this.db
      .prepare('UPDATE goal_proposals SET start_seq = ? WHERE id = ?')
      .run(Number(clock?.seq), id)
  }

  /** How far the starts are counted. Taken before the open items are read. */
  startMark(): number {
    return Number(this.db.prepare('SELECT seq FROM goal_start_clock').get()?.seq ?? 0)
  }

  /** Open proposals of the same briefing that say the same as this one, and that an answer to it ends; none
   *  of one no briefing shows. One an older briefing put beside it for less stays, and waits for an answer of
   *  its own. */
  twins(proposal: StoredGoalProposal): StoredGoalProposal[] {
    const { id, rollupId, mergedInto } = proposal
    const shown = this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.rollup_id = ? AND p.state = 'presented' AND p.id <> ?
           AND g.status <> 'archived' AND COALESCE(p.merged_into, p.id) = ? ORDER BY p.id`
      )
      .all(rollupId, id, mergedInto ?? id)
    return onePieceWith(proposal, shown.flatMap(proposalOf))
  }

  /** Whether an item that asked before a briefing did may still hold an answer nobody read yet: one of
   *  this proposal's, of one an answer to it `covers`, or of any that briefing shows as the same thing.
   *  An answer now could start the same thing twice. */
  isMoving(
    { id, rollupId, mergedInto }: StoredGoalProposal,
    covers: readonly string[] = []
  ): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 AS found FROM goal_proposals WHERE retire_owed = 1
             AND (id IN (SELECT value FROM json_each(?))
               OR (rollup_id = ? AND COALESCE(merged_into, id) = ?)) LIMIT 1`
        )
        .get(JSON.stringify([id, ...covers]), rollupId, mergedInto ?? id) !== undefined
    )
  }

  /** Ends one because the same thing was taken up from another bot. */
  coveredBy(id: string, taken: string, now: number): void {
    if (this.resolve(id, 'withdrawn', now)) {
      this.db.prepare('UPDATE goal_proposals SET merged_into = ? WHERE id = ?').run(taken, id)
    }
  }

  /** Reserves the item a yes starts, for a proposal no item carried, and keeps that yes with it. */
  oweItem(id: string, answer: GoalStartAnswer): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET item_uid = ?, start_owed = 1, start_answer = ?
          WHERE id = ? AND item_uid IS NULL`
      )
      .run(randomUUID(), JSON.stringify(answer), id)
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

  /** Brings back what was put off until now. It has waited for its owner only since, however long the
   *  computer slept past that time. */
  private wake(now: number): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET presented_at = ? WHERE state = 'presented'
           AND snoozed_until <= ? AND presented_at < snoozed_until`
      )
      .run(now, now)
  }

  /** Ends proposals nobody took up in time, and turns stale urgent ones into digest ones. Returns
   *  the ended ones, whose items and worktrees the caller lets go. */
  expire(now: number): StoredGoalProposal[] {
    return this.transaction(() => {
      this.endWithGoals(now)
      this.wake(now)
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
             OR (p.state = 'presented' AND p.presented_at < ? AND COALESCE(p.snoozed_until, 0) <= ?)`
        )
        .all(now - GOAL_TIMES.queuedProposal, now - GOAL_TIMES.presentedProposal, now)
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
