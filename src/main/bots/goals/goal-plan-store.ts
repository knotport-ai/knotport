// What a briefing's proposals are answered with beyond one tap each: putting one off, and a plan of
// several answers its owner confirms once. A plan is checked whole and carried out whole, in one write.
import { randomUUID } from 'node:crypto'
import { GOAL_CARD_ROWS, type GoalPlanAction } from '../../../shared/bots/bot-goal-rollup-cards'
import { GOAL_TIMES } from '../../../shared/bots/bot-goals'
import type { BotItemOwnerActor } from '../bot-items-input'
import { GOAL_CLOSE_NOTES } from './goal-close-notes'
import type { BesideWork } from './goal-active-work'
import type { GoalFeedbackActor } from './goal-feedback'
import type { GoalRefusal } from './goal-findings'
import type { OpenItems } from './goal-open-item'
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
import { kinshipOf } from './goal-same-work'
import { ITEMS_UNREAD } from './goal-work-store'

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
      /** What ended because it is already under way somewhere else, as it stood. */
      ended: StoredGoalProposal[]
      /** Bots whose goals read differently now. */
      changed: string[]
    }
  /** `beside`: open work that may be one of its lines already. */
  | (GoalRefusal & { beside?: BesideWork })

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
        const same = lines.find((line) => {
          const other = this.proposals.get(line.id)
          return (
            line.action === 'accept' &&
            action === 'accept' &&
            other !== null &&
            kinshipOf(other, proposal) === 'same'
          )
        })
        if (same) {
          return {
            ok: false as const,
            refusal: `${GOAL_PLAN_REFUSALS.same} ${same.id} and ${id}. Accept one and pass on the other.`
          }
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
   *  for a line before the briefing did can still be answered. A line to start what is already under way
   *  ends, and the plan with it: its owner sees where before anything else is answered. */
  confirmPlan(
    superagentId: string,
    id: string,
    actor: GoalFeedbackActor,
    now = Date.now(),
    by: BotItemOwnerActor = { kind: 'owner' },
    openItems: OpenItems = ITEMS_UNREAD,
    confirmBeside: readonly string[] = []
  ): GoalPlanOutcome {
    return this.transaction((): GoalPlanOutcome => {
      const found = this.readPlan(superagentId, id, now)
      if (!found) {
        return { ok: false, refusal: GOAL_PLAN_REFUSALS.gone }
      }
      if (found.standing !== 'waiting') {
        const outcome = found.standing === 'confirmed' ? 'already' : found.standing
        return { ok: true, outcome, reading: found, answers: [], ended: [], changed: [] }
      }
      if (found.moving) {
        return { ok: false, refusal: GOAL_PLAN_REFUSALS.moving }
      }
      const endTaken = ({ action, proposal, also }: (typeof found.lines)[number]) => {
        const taken = action === 'accept' && this.underWay(proposal!, also, openItems)
        // A briefing shows them, so no item of theirs is there to be touched.
        const ending = { note: GOAL_CLOSE_NOTES.covered, versions: {}, now }
        return taken ? this.endAsTaken(proposal!, also, taken, ending) : []
      }
      const ended = found.lines.flatMap(endTaken)
      if (ended.length > 0) {
        return {
          ok: true,
          outcome: 'changed',
          reading: this.readPlan(superagentId, id, now)!,
          answers: [],
          ended,
          changed: [superagentId, ...ended.map(({ botId }) => botId)]
        }
      }
      // Lines of one plan are beside each other already, and its owner says yes to all of them at once. One
      // line is asked about at a time, so each is started only by a yes that knew what is open beside it.
      for (const { id: line, action, proposal, also } of found.lines) {
        const own = action === 'accept' && [proposal!, ...this.shownTwins(proposal!, also)]
        const beside = own && this.askBeside(line, openItems, own, confirmBeside)
        if (beside) {
          return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.beside, beside }
        }
      }
      const answers: GoalPlanAnswer[] = []
      const changed = new Set([superagentId])
      for (const line of found.lines) {
        const { action, proposal, also } = line
        // An earlier line may have just started the same thing.
        const again = endTaken(line)
        if (again.length > 0) {
          ended.push(...again)
          again.forEach(({ botId }) => changed.add(botId))
        } else if (action === 'snooze') {
          this.putOff(proposal!, found.plan.snoozeUntil, also, actor, now).forEach((botId) =>
            changed.add(botId)
          )
        } else {
          const answered = this.answer(proposal!, action, also, actor, now, by)
          answers.push({ response: action, ...answered })
          ;[answered.proposal, ...answered.also].forEach(({ botId }) => changed.add(botId))
        }
      }
      // Kept with the yes itself: what is started after it says so, and nothing else takes a line off.
      const starts = found.lines.flatMap(({ id: line, action }) =>
        action === 'accept' ? [line] : []
      )
      this.db
        .prepare('UPDATE goal_plans SET confirmed_at = ?, unstarted = ? WHERE id = ?')
        .run(now, JSON.stringify(starts), id)
      return {
        ok: true,
        outcome: 'confirmed',
        reading: this.readPlan(superagentId, id, now)!,
        answers,
        ended,
        changed: [...changed]
      }
    })
  }

  override decay(now = Date.now()) {
    this.db.prepare('DELETE FROM goal_plans WHERE created_at < ?').run(now - KEPT_MS)
    return super.decay(now)
  }
}
