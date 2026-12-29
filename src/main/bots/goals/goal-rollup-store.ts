// Briefings in the goal store: which proposals one may take, and taking them in one write. A briefing
// only shows proposals; every row stays with the bot that made it.
import { randomUUID } from 'node:crypto'
import {
  GoalRollupCardSchema,
  goalRollupRefs,
  type GoalRollupCard
} from '../../../shared/bots/bot-goal-rollup-cards'
import { SELECT_PROPOSALS } from './goal-proposal-lifecycle'
import { proposalOf, type StoredGoalProposal } from './goal-proposal-row'
import { rollupWith, type GoalRollupDraft } from './goal-rollup-plan'
import { GoalHostSpending, type GoalHostBudget } from './goal-host-spending'
import { GoalItemDebts } from './goal-item-debts'

export const URGENT_ROLLUP_SLOT = 'urgent:'
/** Proposals one digest card holds. */
const RETURNED_AT_ONCE = 20

export type StoredGoalRollup = {
  id: string
  botId: string
  slot: string
  sessionId: string | null
  card: GoalRollupCard
  alerts: boolean
  createdAt: number
}

export type GoalRollupOpening = {
  /** The Superagent whose chat will hold it. */
  botId: string
  slot: string
  sessionId: string | null
  alerts: boolean
  draft: GoalRollupDraft
  /** The bots' own digest slots this briefing stands in for. */
  standsFor: readonly { botId: string; slot: string }[]
  /** By proposal, how the item that carries it stood when its owner had not touched it. */
  itemVersions?: Readonly<Record<string, number>>
  /** For an urgent card: what the day has left for them. */
  urgentBudget?: GoalHostBudget
}

export class GoalRollupStore extends GoalItemDebts {
  private readonly spending = new GoalHostSpending(this.db)

  /** What a briefing may bring beside its bots' new ones: `standing` is still carried by an item of
   *  its bot, or was in the briefing of a Superagent that is gone; `woken` was put off until now. */
  rollupCandidates(
    superagentId: string,
    botIds: readonly string[],
    now = Date.now()
  ): Record<'standing' | 'woken', StoredGoalProposal[]> {
    const open = this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE g.bot_id IN (SELECT value FROM json_each(?)) AND p.state = 'presented'
           AND g.status <> 'archived' ORDER BY p.rank DESC, p.created_at, p.id LIMIT 500`
      )
      .all(JSON.stringify(botIds))
      .flatMap(proposalOf)
    const own = new Set(
      this.db
        .prepare('SELECT id FROM goal_rollups WHERE bot_id = ?')
        .all(superagentId)
        .map((row) => String(row.id))
    )
    const here = ({ rollupId }: StoredGoalProposal): boolean =>
      rollupId !== null && own.has(rollupId)
    const awake = ({ snoozedUntil }: StoredGoalProposal): boolean =>
      snoozedUntil === null || snoozedUntil <= now
    return {
      standing: open.filter((proposal) => !here(proposal) && awake(proposal)),
      woken: open.filter(
        (proposal) => here(proposal) && proposal.snoozedUntil !== null && awake(proposal)
      )
    }
  }

  /** Makes the slot's briefing and takes its proposals, all or nothing, so no proposal is on two and
   *  none is taken without a card. Null when the slot had one, the day's urgent ones are spent, or
   *  nothing is left to bring. */
  openRollup(opening: GoalRollupOpening, now = Date.now()): StoredGoalRollup | null {
    return this.transaction(() => {
      const { botId, slot, sessionId, alerts, draft, standsFor, itemVersions, urgentBudget } =
        opening
      const cards = urgentBudget ? goalRollupRefs(draft) : []
      if (
        this.rollupBegun(botId, slot) ||
        cards.some((ref) => !this.mayShowUrgent(ref.id, urgentBudget!))
      ) {
        return null
      }
      const id = `r_${randomUUID()}`
      const taken = new Set(
        goalRollupRefs(draft).flatMap((ref) =>
          this.takeInto(id, ref.id, itemVersions?.[ref.id] ?? null, now) ? [ref.id] : []
        )
      )
      if (taken.size === 0) {
        return null
      }
      cards.forEach((ref) => this.spending.record('urgent_card', ref.id, now))
      const card: GoalRollupCard = { ...rollupWith(draft, taken), rollupId: id }
      for (const { id: kept, also = [] } of [...card.rows, ...card.more, ...card.filtered]) {
        for (const other of also) {
          this.db
            .prepare('UPDATE goal_proposals SET merged_into = ? WHERE id = ?')
            .run(kept, other.id)
        }
      }
      this.db
        .prepare(
          `INSERT INTO goal_rollups (id, bot_id, slot, session_id, card, alerts, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, botId, slot, sessionId, JSON.stringify(card), alerts ? 1 : 0, now)
      // Each of its bots spoke in this slot, so none brings a digest of its own in it later.
      for (const spent of standsFor) {
        this.db
          .prepare(
            `INSERT INTO goal_digests (id, bot_id, slot, created_at, delivered_at)
             VALUES (?, ?, ?, ?, ?) ON CONFLICT (bot_id, slot) DO NOTHING`
          )
          .run(`d_${randomUUID()}`, spent.botId, spent.slot, now, now)
      }
      return { id, botId, slot, sessionId, card, alerts, createdAt: now }
    })
  }

  /** One proposal into a briefing. The item that carried it is let go here and closed afterwards. Not
   *  one an earlier briefing still has to let go of an item for, which would part it from the others it
   *  is held to. */
  private takeInto(rollupId: string, id: string, itemVersion: number | null, now: number): boolean {
    const proposal = this.proposals.get(id)
    return (
      proposal !== null &&
      !this.proposals.isMoving(proposal) &&
      this.db
        .prepare(
          `UPDATE goal_proposals SET state = 'presented', presented_at = ?, digest_id = ?,
             rollup_id = ?, merged_into = NULL, snoozed_until = NULL, alerts = 0,
             retire_owed = CASE WHEN item_uid IS NULL THEN retire_owed ELSE 1 END,
             retired_item_version = CASE WHEN item_uid IS NULL THEN retired_item_version ELSE ? END,
             retired_item_uid = COALESCE(item_uid, retired_item_uid), item_uid = NULL
            WHERE id = ? AND goal_id IN (SELECT id FROM goals WHERE status <> 'archived')
              AND ((state IN ('candidate','queued') AND digest_id IS NULL)
                OR (state = 'presented' AND (snoozed_until IS NULL OR snoozed_until <= ?)))`
        )
        .run(now, rollupId, rollupId, itemVersion, id, now).changes > 0
    )
  }

  rollupBegun(superagentId: string, slot: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS found FROM goal_rollups WHERE bot_id = ? AND slot = ?')
        .get(superagentId, slot) !== undefined
    )
  }

  private mayShowUrgent(proposalId: string, budget: GoalHostBudget): boolean {
    return this.spending.roomFor('urgent_card', proposalId, budget) !== 'spent'
  }

  /** One of the day's urgent cards for a proposal its own bot shows; asked again, still its own. */
  takeUrgentCard(proposalId: string, budget: GoalHostBudget, now = Date.now()): boolean {
    return this.transaction(() => {
      const may = this.mayShowUrgent(proposalId, budget)
      if (may) {
        this.spending.record('urgent_card', proposalId, now)
      }
      return may
    })
  }

  /** The Superagent was brought a briefing, or an urgent card, before. */
  everRolledUp(superagentId: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS found FROM goal_rollups WHERE bot_id = ? LIMIT 1')
        .get(superagentId) !== undefined
    )
  }

  /** Made and never written into the chat: a restart came between. */
  undeliveredRollups(): StoredGoalRollup[] {
    return this.db
      .prepare('SELECT * FROM goal_rollups WHERE delivered_at IS NULL ORDER BY created_at, id')
      .all()
      .flatMap((row) => {
        let card: unknown
        try {
          card = JSON.parse(String(row.card))
        } catch {
          return []
        }
        const parsed = GoalRollupCardSchema.safeParse(card)
        return parsed.success
          ? [
              {
                id: String(row.id),
                botId: String(row.bot_id),
                slot: String(row.slot),
                sessionId: row.session_id == null ? null : String(row.session_id),
                card: parsed.data,
                alerts: row.alerts === 1,
                createdAt: Number(row.created_at)
              }
            ]
          : []
      })
  }

  rollupDelivered(id: string, now = Date.now()): void {
    this.db
      .prepare('UPDATE goal_rollups SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL')
      .run(now, id)
  }

  /** The Superagent's briefed proposals still waiting for an answer, best first. */
  briefedProposals(superagentId: string): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} JOIN goal_rollups r ON r.id = p.rollup_id
          WHERE r.bot_id = ? AND p.state = 'presented' AND g.status <> 'archived'
          ORDER BY r.created_at DESC, p.rank DESC, p.id LIMIT 200`
      )
      .all(superagentId)
      .flatMap(proposalOf)
  }

  /** Everything one briefing still has that waits for an answer, put off or not. */
  waitingInRollup(rollupId: string): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.rollup_id = ? AND p.state = 'presented'
           AND g.status <> 'archived' ORDER BY p.rank DESC, p.id`
      )
      .all(rollupId)
      .flatMap(proposalOf)
  }

  /** How many of a Superagent's wait now, leaving out what was put off. */
  briefedWaiting(superagentId: string, now = Date.now()): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS waiting FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
          JOIN goal_rollups r ON r.id = p.rollup_id
          WHERE r.bot_id = ? AND p.state = 'presented' AND g.status <> 'archived'
            AND (p.snoozed_until IS NULL OR p.snoozed_until <= ?)`
      )
      .get(superagentId, now)
    return Number(row?.waiting ?? 0)
  }

  /** Bots with a proposal only a briefing shows. */
  briefedBots(): string[] {
    return this.db
      .prepare(
        `SELECT DISTINCT g.bot_id FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
          WHERE p.rollup_id IS NOT NULL AND p.state = 'presented' AND g.status <> 'archived'
          ORDER BY 1`
      )
      .all()
      .map((row) => String(row.bot_id))
  }

  /** Bots whose Look around suggestions become proposals, so a briefing brings those too. */
  mirroringBots(): string[] {
    return this.db
      .prepare(
        "SELECT bot_id FROM goals WHERE kind = 'default' AND status = 'active' ORDER BY bot_id"
      )
      .all()
      .map((row) => String(row.bot_id))
  }

  /** Gives a bot back what briefings, or only the named one, showed and nobody answered: a digest of
   *  its own is begun with them, which `GoalPresenter.recover` finishes as it does one a restart cut
   *  short. Not what a goal that ended proposed, nor one shown as the same thing as one whose old item
   *  is still to be let go or read: apart from it, a yes here could start what was started there. */
  returnFromRollup(botId: string, rollupId: string | null, now = Date.now()): number {
    return this.transaction(() => {
      const ids = this.db
        .prepare(
          `${SELECT_PROPOSALS} WHERE g.bot_id = ? AND p.rollup_id = COALESCE(?, p.rollup_id)
              AND p.state = 'presented' AND g.status <> 'archived'
              AND (p.snoozed_until IS NULL OR p.snoozed_until <= ?)
            ORDER BY p.rank DESC, p.id`
        )
        .all(botId, rollupId, now)
        .flatMap(proposalOf)
        .filter((proposal) => !this.proposals.isMoving(proposal))
        .slice(0, RETURNED_AT_ONCE)
        .map(({ id }) => id)
      if (ids.length === 0) {
        return 0
      }
      const digestId = `d_${randomUUID()}`
      this.db
        .prepare('INSERT INTO goal_digests (id, bot_id, slot, created_at) VALUES (?, ?, ?, ?)')
        .run(digestId, botId, `returned:${digestId}`, now)
      for (const id of ids) {
        this.db
          .prepare(
            `UPDATE goal_proposals SET state = 'queued', digest_id = ?, item_uid = ?, rollup_id = NULL,
               merged_into = NULL, snoozed_until = NULL, presented_at = NULL, alerts = 0 WHERE id = ?`
          )
          .run(digestId, randomUUID(), id)
      }
      return ids.length
    })
  }

  // The one triage run a briefing may have

  /** False when this slot already had its run, for whichever Superagent, or the day's are spent. */
  beginRollupTriage(
    run: { sessionId: string; botId: string; slot: string; startedAt: number },
    budget: GoalHostBudget
  ): boolean {
    return this.transaction(() => {
      if (this.spending.roomFor('briefing_run', run.slot, budget) !== 'room') {
        return false
      }
      this.spending.record('briefing_run', run.slot, run.startedAt)
      this.db
        .prepare(
          `INSERT INTO goal_rollup_triages (session_id, bot_id, slot, started_at)
           VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`
        )
        .run(run.sessionId, run.botId, run.slot, run.startedAt)
      return true
    })
  }

  endRollupTriage(sessionId: string, now: number, error?: string): void {
    this.db
      .prepare(
        'UPDATE goal_rollup_triages SET ended_at = ?, error = ? WHERE session_id = ? AND ended_at IS NULL'
      )
      .run(now, error ?? null, sessionId)
  }

  override decay(now = Date.now()) {
    this.spending.forgetOld(now)
    return super.decay(now)
  }
}
