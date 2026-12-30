// What a briefing's proposals are answered with beyond one tap each: putting one off, and a plan of
// several answers its owner confirms once. A plan is checked whole and carried out whole, in one write.
import { randomUUID } from 'node:crypto'
import { GOAL_CARD_ROWS, type GoalPlanAction } from '../../../shared/bots/bot-goal-rollup-cards'
import { GOAL_TIMES } from '../../../shared/bots/bot-goals'
import type { BotItemOwnerActor } from '../bot-items-input'
import type { GoalFeedbackActor } from './goal-feedback'
import type { GoalRefusal } from './goal-findings'
import { planOf, type GoalPlanLine } from './goal-plan-row'
import {
  briefedStanding,
  decisionsOf,
  goalPlanReading,
  type GoalPlanReading
} from './goal-plan-standing'
import type { StoredGoalProposal } from './goal-proposal-row'
import { GoalRollupStore } from './goal-rollup-store'
import { GOAL_PLAN_REFUSALS, GOAL_PROPOSAL_REFUSALS, type GoalAnswering } from './goal-store-types'

const KEPT_MS = GOAL_TIMES.archivedFinding

export type GoalPlanAnswer = {
  response: Exclude<GoalPlanAction, 'snooze'>
  proposal: StoredGoalProposal
  also: StoredGoalProposal[]
}

export type GoalPlanOutcome =
  | {
      ok: true
      outcome: 'confirmed' | 'already' | 'expired' | 'changed'
      reading: GoalPlanReading
      /** What was answered just now: empty unless confirmed. */
      answers: GoalPlanAnswer[]
      /** Bots whose goals read differently now. */
      changed: string[]
    }
  | GoalRefusal

export class GoalPlanStore extends GoalRollupStore {
  /** Puts a briefed proposal off until a time, or brings it back, with the ones that say the same and
   *  were shown beside it. Refused unless it still waits in a briefing, and in the one it was said in,
   *  so one that was answered or withdrawn puts nothing else off, nor does one whose old item its owner
   *  may still be answering. One an item carries is snoozed on the item. */
  snoozeProposal(
    botId: string,
    id: string,
    until: number | null,
    actor: GoalFeedbackActor,
    now = Date.now(),
    { covers = [], rollupId }: Pick<GoalAnswering, 'covers' | 'rollupId'> = {}
  ): { ok: true; changed: string[] } | GoalRefusal {
    return this.transaction(() => {
      const refuse = (refusal: string): GoalRefusal => ({ ok: false, refusal })
      const proposal = this.proposals.get(id)
      if (proposal?.botId !== botId || proposal.state !== 'presented') {
        return refuse(GOAL_PROPOSAL_REFUSALS.gone)
      }
      if (rollupId !== undefined && proposal.rollupId !== rollupId) {
        return refuse(GOAL_PROPOSAL_REFUSALS.elsewhere)
      }
      if (this.proposals.isMoving(proposal, covers)) {
        return refuse(GOAL_PROPOSAL_REFUSALS.moving)
      }
      return briefedStanding(proposal) === 'waiting'
        ? { ok: true, changed: this.putOff(proposal, until, covers, actor, now) }
        : refuse(GOAL_PROPOSAL_REFUSALS.gone)
    })
  }

  private putOff(
    proposal: StoredGoalProposal,
    until: number | null,
    covers: readonly string[],
    actor: GoalFeedbackActor,
    now: number
  ): string[] {
    const group = [proposal, ...this.shownTwins(proposal, covers)]
    for (const entry of group) {
      this.db
        .prepare(
          `UPDATE goal_proposals SET snoozed_until = ?, presented_at = ?, decisions = decisions + 1
            WHERE id = ?`
        )
        // Brought back early, it waits its full time from now.
        .run(
          until,
          until === null && entry.snoozedUntil !== null ? now : entry.presentedAt,
          entry.id
        )
      if (until !== null) {
        this.learn(entry, 'snooze', actor, now)
      }
    }
    return group.map((entry) => entry.botId)
  }

  /** Keeps a plan with everything its answers reach as of now, before its card is written: the card
   *  shows what comes back, and Confirm holds it to that. */
  drawPlan(
    superagentId: string,
    sessionId: string,
    asked: readonly { id: string; action: GoalPlanAction }[],
    snoozeUntil: number | null,
    now = Date.now()
  ): { ok: true; reading: GoalPlanReading } | GoalRefusal {
    if (asked.length === 0 || asked.length > GOAL_CARD_ROWS) {
      return { ok: false, refusal: GOAL_PLAN_REFUSALS.size }
    }
    return this.transaction(() => {
      const lines: GoalPlanLine[] = []
      for (const { id, action } of asked) {
        const proposal = this.proposals.get(id)
        if (
          !proposal?.rollupId ||
          briefedStanding(proposal) !== 'waiting' ||
          !this.isBriefedTo(superagentId, proposal.rollupId)
        ) {
          return { ok: false as const, refusal: GOAL_PLAN_REFUSALS.answered }
        }
        const twins = this.proposals.twins(proposal)
        if (lines.some((line) => line.id === id || line.also.includes(id))) {
          return { ok: false as const, refusal: GOAL_PLAN_REFUSALS.twice }
        }
        if ([proposal, ...twins].some(({ goalStatus }) => goalStatus !== 'active')) {
          return { ok: false as const, refusal: `${GOAL_PLAN_REFUSALS.paused} ${id}.` }
        }
        lines.push({
          id,
          botId: proposal.botId,
          action,
          rollupId: proposal.rollupId,
          also: twins.map((twin) => twin.id),
          decisions: decisionsOf([proposal, ...twins])
        })
      }
      const id = `pl_${randomUUID()}`
      const expiresAt = Math.min(now + GOAL_TIMES.plan, snoozeUntil ?? Infinity)
      this.db
        .prepare(
          `INSERT INTO goal_plans (id, bot_id, session_id, actions, snooze_until, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, superagentId, sessionId, JSON.stringify(lines), snoozeUntil, now, expiresAt)
      return { ok: true as const, reading: this.readPlan(superagentId, id, now)! }
    })
  }

  private isBriefedTo(superagentId: string, rollupId: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS found FROM goal_rollups WHERE id = ? AND bot_id = ?')
        .get(rollupId, superagentId) !== undefined
    )
  }

  /** Its card is in the chat, saying `summary`. */
  planDelivered(id: string, summary: string, now = Date.now()): void {
    this.db
      .prepare(
        'UPDATE goal_plans SET delivered_at = ?, summary = ? WHERE id = ? AND delivered_at IS NULL'
      )
      .run(now, summary, id)
  }

  /** Its card never reached a chat, so nobody can confirm it. */
  dropPlan(id: string): void {
    this.db.prepare('DELETE FROM goal_plans WHERE id = ? AND confirmed_at IS NULL').run(id)
  }

  readPlan(superagentId: string, id: string, now = Date.now()): GoalPlanReading | null {
    const plan = this.db
      .prepare('SELECT * FROM goal_plans WHERE id = ? AND bot_id = ?')
      .all(id, superagentId)
      .flatMap(planOf)[0]
    if (!plan) {
      return null
    }
    return goalPlanReading(this.proposals, plan, now)
  }

  /** The owner's one Confirm. Every line is checked before any is answered, so a plan that no longer
   *  holds, even in one line, changes nothing and says which. Nor does one while the item that asked
   *  for a line before the briefing did can still be answered. */
  confirmPlan(
    superagentId: string,
    id: string,
    actor: GoalFeedbackActor,
    now = Date.now(),
    by: BotItemOwnerActor = { kind: 'owner' }
  ): GoalPlanOutcome {
    return this.transaction((): GoalPlanOutcome => {
      const found = this.readPlan(superagentId, id, now)
      if (!found) {
        return { ok: false, refusal: GOAL_PLAN_REFUSALS.gone }
      }
      if (found.standing !== 'waiting') {
        const outcome = found.standing === 'confirmed' ? 'already' : found.standing
        return { ok: true, outcome, reading: found, answers: [], changed: [] }
      }
      if (found.moving) {
        return { ok: false, refusal: GOAL_PLAN_REFUSALS.moving }
      }
      const answers: GoalPlanAnswer[] = []
      const changed = new Set([superagentId])
      for (const { action, proposal, also } of found.lines) {
        if (action === 'snooze') {
          this.putOff(proposal!, found.plan.snoozeUntil, also, actor, now).forEach((botId) =>
            changed.add(botId)
          )
        } else {
          const answered = this.answer(proposal!, action, also, actor, now, by)
          answers.push({ response: action, ...answered })
          ;[answered.proposal, ...answered.also].forEach(({ botId }) => changed.add(botId))
        }
      }
      this.db.prepare('UPDATE goal_plans SET confirmed_at = ? WHERE id = ?').run(now, id)
      return {
        ok: true,
        outcome: 'confirmed',
        reading: this.readPlan(superagentId, id, now)!,
        answers,
        changed: [...changed]
      }
    })
  }

  override decay(now = Date.now()) {
    this.db.prepare('DELETE FROM goal_plans WHERE created_at < ?').run(now - KEPT_MS)
    return super.decay(now)
  }
}
