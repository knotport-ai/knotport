// What the items file still has to follow: an old item to close, or a new one to make. The two files
// can't be written together, so each debt is stored with the change that made it and paid afterwards.
import type { GoalPatch } from '../../../shared/bots/bot-goals'
import { proposalOf, type StoredGoalProposal } from './goal-proposal-row'
import { SELECT_PROPOSALS } from './goal-proposal-lifecycle'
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

  itemStarted(id: string): void {
    this.db
      .prepare(
        `UPDATE goal_proposals SET start_owed = 0, start_failures = 0, start_answer = NULL
          WHERE id = ?`
      )
      .run(id)
  }

  /** Making it failed; it stays owed. */
  itemStartFailed(id: string): void {
    this.db
      .prepare(
        'UPDATE goal_proposals SET start_failures = start_failures + 1 WHERE id = ? AND start_owed = 1'
      )
      .run(id)
  }

  /** Its owner turned to the item just as the briefing took it, so the item carries it again. What they
   *  said there is still to be read, and until `itemRead` the debt stays: a restart in between reads it
   *  then, and nothing that says the same is answered before. False for one that ended meanwhile, which
   *  no item asks for again. */
  keepItem(id: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE goal_proposals SET item_uid = retired_item_uid, retired_item_uid = NULL,
             retired_item_version = NULL
            WHERE id = ? AND retire_owed = 1 AND item_uid IS NULL AND retired_item_uid IS NOT NULL
              AND state = 'presented' AND goal_id IN (SELECT id FROM goals WHERE status <> 'archived')`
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
