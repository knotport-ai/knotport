// What the items file still has to follow: an old item to close, or a new one to make. The two files
// can't be written together, so each debt is stored with the change that made it and paid afterwards.
import type { GoalPatch } from '../../../shared/bots/bot-goals'
import { GOAL_CLOSE_NOTES } from './goal-close-notes'
import { proposalOf, SELECT_PROPOSALS, type StoredGoalProposal } from './goal-proposal-row'
import type { GoalOutcome } from './goal-store-types'
import { GoalWorkStore } from './goal-work-store'

export class GoalItemDebts extends GoalWorkStore {
  /** A goal that ends takes what it still had open with it, in the same write. */
  override updateGoal(
    botId: string,
    goalId: string,
    patch: GoalPatch,
    now = Date.now()
  ): GoalOutcome {
    return this.transaction(() => {
      const outcome = super.updateGoal(botId, goalId, patch, now)
      if (outcome.ok && outcome.goal.status === 'archived') {
        this.proposals.endWithGoals(now, goalId)
      }
      return outcome
    })
  }

  /** Proposals whose old item is still to close, or whose item is still to be made. */
  owedItems(): StoredGoalProposal[] {
    return this.db
      .prepare(`${SELECT_PROPOSALS} WHERE p.retire_owed = 1 OR p.start_owed = 1 ORDER BY p.id`)
      .all()
      .flatMap(proposalOf)
  }

  /** Yeses another bot gave this one to start that it has not started. */
  protected owedStartsOf(botId: string): StoredGoalProposal[] {
    return this.db
      .prepare(`${SELECT_PROPOSALS} WHERE p.assignee_bot_id = ? AND p.start_owed = 1`)
      .all(botId)
      .flatMap(proposalOf)
  }

  /** Of these, and of what their briefing shows as the same thing, the ones it took whose old item is
   *  still to be let go or read: until then, what their owner said there does not count yet. */
  movingProposals(ids: readonly string[]): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.retire_owed = 1 AND EXISTS (
           SELECT 1 FROM goal_proposals q WHERE q.id IN (SELECT value FROM json_each(?))
             AND (p.id = q.id OR (p.rollup_id = q.rollup_id
               AND COALESCE(p.merged_into, p.id) = COALESCE(q.merged_into, q.id))))
         ORDER BY p.id`
      )
      .all(JSON.stringify(ids))
      .flatMap(proposalOf)
  }

  /** Its old item is closed, or gone. */
  itemRetired(id: string): void {
    this.db
      .prepare('UPDATE goal_proposals SET retire_owed = 0 WHERE id = ? AND item_uid IS NULL')
      .run(id)
  }

  /** Its item is there. Counted as a start once more, in the write that lets go of the debt: whoever read
   *  the open items before it was made still finds it here. */
  itemStarted(id: string): void {
    this.transaction(() => {
      this.proposals.countStart(id)
      this.db
        .prepare(
          `UPDATE goal_proposals SET start_owed = 0, start_failures = 0, start_answer = NULL
            WHERE id = ?`
        )
        .run(id)
      this.db
        .prepare(
          `UPDATE goal_plans SET unstarted = (SELECT json_group_array(value)
               FROM json_each(goal_plans.unstarted) WHERE value <> ?1)
            WHERE unstarted IS NOT NULL
              AND EXISTS (SELECT 1 FROM json_each(goal_plans.unstarted) WHERE value = ?1)`
        )
        .run(id)
    })
  }

  /** The items file has something open that does this already, so the yes started nothing: it ends for
   *  that item, as if the yes had found it. An item of its own that still asks is owed its close. */
  startCovered(id: string, itemUid: string, now = Date.now()): StoredGoalProposal | null {
    return this.transaction(() => {
      const ended =
        this.db
          .prepare(
            `UPDATE goal_proposals SET state = 'withdrawn', resolved_at = ?, merged_into = NULL,
               covered_item_uid = ?, end_note = ?,
               retire_owed = CASE WHEN start_owed = 1 OR item_uid IS NULL THEN retire_owed ELSE 1 END,
               retired_item_uid = CASE WHEN start_owed = 1 THEN retired_item_uid
                 ELSE COALESCE(item_uid, retired_item_uid) END,
               item_uid = NULL, start_owed = 0, start_failures = 0, start_answer = NULL
              WHERE id = ? AND state = 'accepted'`
          )
          .run(now, itemUid, GOAL_CLOSE_NOTES.covered, id).changes > 0
      return ended ? this.proposals.get(id) : null
    })
  }

  /** Takes back a yes that could not start, since the bot it was for can't: it waits for its owner again,
   *  with the others that yes answered, and teaches nothing. */
  startRefused(id: string): StoredGoalProposal | null {
    return this.transaction(() => {
      const proposal = this.proposals.get(id)
      if (proposal?.state !== 'accepted') {
        return null
      }
      this.db
        .prepare(
          `DELETE FROM goal_feedback WHERE proposal_id = ? AND at = ?
             AND kind IN ('accepted','auto_draft_next')`
        )
        .run(id, proposal.resolvedAt)
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = 'presented', resolved_at = NULL
            WHERE merged_into = ? AND rollup_id = ? AND state = 'withdrawn' AND resolved_at = ?`
        )
        .run(id, proposal.rollupId, proposal.resolvedAt)
      this.db
        .prepare(
          `UPDATE goal_proposals SET resolved_at = NULL, merged_into = NULL,
             state = CASE WHEN presented_at IS NULL THEN 'queued' ELSE 'presented' END,
             item_uid = CASE WHEN start_owed = 1 THEN NULL ELSE item_uid END,
             start_owed = 0, start_failures = 0, start_answer = NULL
            WHERE id = ?`
        )
        .run(id)
      return this.proposals.get(id)
    })
  }

  /** Making it failed; it stays owed. */
  itemStartFailed(id: string): void {
    this.db
      .prepare(
        'UPDATE goal_proposals SET start_failures = start_failures + 1 WHERE id = ? AND start_owed = 1'
      )
      .run(id)
  }

  /** Its owner turned to the item just as the briefing took it, or as Knotport ended it by itself, so the
   *  item carries it again. What they said there is still to be read, and until `itemRead` the debt stays:
   *  a restart in between reads it then, and nothing that says the same is answered before. False for one
   *  that ended otherwise meanwhile, which no item asks for again. */
  keepItem(id: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE goal_proposals SET item_uid = retired_item_uid, retired_item_uid = NULL,
             retired_item_version = NULL, state = 'presented', end_note = NULL,
             resolved_at = CASE WHEN state = 'presented' THEN resolved_at END,
             merged_into = CASE WHEN state = 'presented' THEN merged_into END,
             covered_item_uid = CASE WHEN state = 'presented' THEN covered_item_uid END
            WHERE id = ? AND retire_owed = 1 AND item_uid IS NULL AND retired_item_uid IS NOT NULL
              AND (state = 'presented' OR (state = 'withdrawn' AND end_note IS NOT NULL))
              AND goal_id IN (SELECT id FROM goals WHERE status <> 'archived')`
        )
        .run(id).changes > 0
    )
  }

  /** What its owner said on an item they kept counts now, and the briefing has the proposal no more. The
   *  ones it stood for there come again in the next one. Until then another of them stands for the rest,
   *  so each is still held to one whose own item is not read yet, answered or not. */
  itemRead(id: string, now = Date.now()): void {
    this.transaction(() => {
      const proposal = this.proposals.get(id)
      if (!proposal?.retireOwed || proposal.itemUid === null) {
        return
      }
      const left = "rollup_id = ? AND merged_into = ? AND (state = 'presented' OR retire_owed = 1)"
      const next = this.db
        .prepare(
          `SELECT id FROM goal_proposals WHERE ${left}
            ORDER BY state = 'presented' DESC, rank DESC, id LIMIT 1`
        )
        .get(proposal.rollupId, id)
      if (next) {
        this.db
          .prepare(
            `UPDATE goal_proposals SET merged_into = NULLIF(?, id), snoozed_until = ? WHERE ${left}`
          )
          .run(String(next.id), now, proposal.rollupId, id)
      }
      this.db
        .prepare(
          `UPDATE goal_proposals SET retire_owed = 0, rollup_id = NULL, merged_into = NULL
            WHERE id = ?`
        )
        .run(id)
    })
  }
}
