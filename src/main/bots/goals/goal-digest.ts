// Presenting proposals: a morning and an afternoon digest of the best few, and an urgent one by
// itself. Each slot is claimed once and each proposal's item reserved before it exists, and its card
// has the slot's own id, so a restart at any point finishes what was begun and repeats nothing.
import type { Bot } from '../../../shared/bot-types'
import {
  goalDigestDueAt,
  inQuietHours,
  type GoalDigestDue
} from '../../../shared/bots/bot-goal-cadence'
import {
  goalDigestBody,
  goalUrgentBody,
  type AgentJournalGoalCardItem
} from '../../../shared/bots/bot-goal-cards'
import { GOAL_LIMITS, goalCalibrating, type Goal } from '../../../shared/bots/bot-goals'
import { goalBudgetDayStart } from './goal-triage-admission'
import type { GoalStoreRemote } from './goal-store-ops'
import type { StoredGoalProposal } from './goal-proposal-row'
import { reviewUrgentProposal } from './goal-urgent-gate'

export type GoalPresenterDeps = {
  store: () => Pick<
    GoalStoreRemote,
    | 'goals'
    | 'goal'
    | 'pendingFindings'
    | 'readyForDigest'
    | 'reserveProposal'
    | 'unfinishedPresentations'
    | 'proposalPresented'
    | 'proposalToDigest'
    | 'proposalEvidence'
    | 'listProposals'
    | 'urgentHistory'
    | 'claimDigest'
    | 'unsentDigests'
    | 'digestBegun'
    | 'digestDelivered'
    | 'autoHandled'
  >
  /** Makes the item that carries it; repeatable. */
  carry: (bot: Bot, proposal: StoredGoalProposal) => Promise<unknown>
  /** A quiet card in the Home Chat: no turn, no alert, nothing unread. Repeatable by its id. */
  note: (bot: Bot, card: AgentJournalGoalCardItem, id: string) => Promise<void>
  alert: (bot: Bot, proposal: StoredGoalProposal) => Promise<void>
  now: () => number
}

/** The slot in force for a bot, and the goals that speak in it. */
export function botDigestDue(
  goals: readonly Goal[],
  now: number
): { due: GoalDigestDue; goalIds: ReadonlySet<string> } | null {
  const slots = goals.flatMap((goal) => {
    const due = goal.status === 'active' ? goalDigestDueAt(goal.cadence, now) : null
    return due ? [{ goal, due }] : []
  })
  const latest = slots.toSorted((a, b) => b.due.at - a.due.at)[0]?.due
  if (!latest) {
    return null
  }
  return {
    due: latest,
    goalIds: new Set(
      slots
        .filter(({ goal, due }) => due.key === latest.key && !inQuietHours(goal.cadence, now))
        .map(({ goal }) => goal.id)
    )
  }
}

const URGENT_SLOT = 'urgent:'
const refOf = ({ id, title }: StoredGoalProposal): { id: string; title: string } => ({ id, title })

export class GoalPresenter {
  /** The last slot each goal was heard in and had nothing for. Kept in memory: after a restart a
   *  slot is only heard again, which brings what came since a little early. */
  private readonly passed = new Map<string, string>()

  constructor(private readonly deps: GoalPresenterDeps) {}

  /** This slot came and the goal had nothing for it, so its later news waits for the next one. */
  passedQuietly(goalId: string, slotKey: string): boolean {
    return this.passed.get(goalId) === slotKey
  }

  /** Finishes presentations a restart cut short, and the card and alert each still owes. */
  async recover(bot: Bot): Promise<void> {
    const store = this.deps.store()
    for (const proposal of await store.unfinishedPresentations(bot.id)) {
      await this.deps.carry(bot, proposal)
      await store.proposalPresented(proposal.id, this.deps.now())
    }
    for (const { id, slot } of await store.unsentDigests(bot.id)) {
      const held = await store.listProposals(bot.id, { digestId: id })
      const waiting = held.filter(({ state }) => state === 'presented')
      if (waiting.length === 0) {
        // All were answered or ran out meanwhile, so there is nothing left to say.
        await store.digestDelivered(id, this.deps.now())
        continue
      }
      const alerting = waiting.find(({ alerts }) => alerts)
      const goal = alerting ? await store.goal(alerting.goalId) : null
      const mayAlert =
        goal?.status === 'active' &&
        (!inQuietHours(goal.cadence, this.deps.now()) ||
          (alerting?.urgency === 'urgent' && goal.cadence.urgentDuringQuiet))
      await this.send(
        bot,
        id,
        slot.startsWith(URGENT_SLOT)
          ? goalUrgentBody({ botId: bot.id, proposal: refOf(waiting[0]!) })
          : await this.digestCard(bot, id, held),
        mayAlert ? alerting : undefined
      )
    }
  }

  /** What every presentation ends with, in an order a restart can repeat: the card is written once
   *  under the slot's id, and the slot counts as sent last. */
  private async send(
    bot: Bot,
    digestId: string,
    card: AgentJournalGoalCardItem,
    alerting: StoredGoalProposal | undefined
  ): Promise<void> {
    await this.deps.note(bot, card, `goal-card:${digestId}`)
    if (alerting) {
      await this.deps.alert(bot, alerting)
    }
    await this.deps.store().digestDelivered(digestId, this.deps.now())
  }

  /** Reads what was handled alone since the last digest sent, so it is made before this one is. */
  private async digestCard(
    bot: Bot,
    digestId: string,
    proposals: readonly StoredGoalProposal[]
  ): Promise<AgentJournalGoalCardItem> {
    const handled = await this.deps.store().autoHandled(bot.id)
    return goalDigestBody({
      botId: bot.id,
      digestId,
      proposals: proposals.map(refOf),
      handled: handled.slice(0, 5).map(({ title }) => title),
      handledCount: handled.length
    })
  }

  /** Urgent proposals waiting on the host's review. */
  async urgent(bot: Bot): Promise<number> {
    let presented = 0
    const store = this.deps.store()
    const now = this.deps.now()
    const waiting = await store.listProposals(bot.id, { states: ['candidate'] })
    for (const proposal of waiting.filter(({ digestId }) => digestId === null)) {
      const goal = await store.goal(proposal.goalId)
      if (!goal) {
        continue
      }
      const review = reviewUrgentProposal(
        goal,
        proposal,
        await store.proposalEvidence(proposal.id),
        await store.urgentHistory(goal.id, goalBudgetDayStart(now), now),
        now
      )
      if (review.verdict === 'digest') {
        await store.proposalToDigest(proposal.id)
      } else if (review.verdict === 'present') {
        const slot = await store.claimDigest(bot.id, `${URGENT_SLOT}${proposal.id}`, now)
        const alerting = await this.present(bot, slot.id, [proposal], proposal.id)
        const card = goalUrgentBody({ botId: bot.id, proposal: refOf(proposal) })
        await this.send(bot, slot.id, card, alerting)
        presented += 1
      }
    }
    return presented
  }

  /** The due slot's digest, once. With nothing to say none is begun, so a goal made later in the slot,
   *  or one its quiet hours held back, still brings its first proposals today. */
  async digest(bot: Bot): Promise<number> {
    const store = this.deps.store()
    const now = this.deps.now()
    const goals = await store.goals(bot.id)
    const slot = botDigestDue(goals, now)
    if (!slot || slot.goalIds.size === 0 || (await store.digestBegun(bot.id, slot.due.key))) {
      return 0
    }
    const { key, at } = slot.due
    const heard = goals.filter(({ id }) => slot.goalIds.has(id) && !this.passedQuietly(id, key))
    const chosen = (await store.readyForDigest(bot.id))
      .filter((proposal) => heard.some(({ id }) => id === proposal.goalId))
      .slice(0, GOAL_LIMITS.digestProposals)
    if (chosen.length === 0) {
      // Findings it was to read may still wait, for room or for a run to be tried again.
      const unread = (await store.pendingFindings(bot.id)).some(
        ({ firstSeenAt }) => firstSeenAt <= at
      )
      const present = heard.filter(({ createdAt }) => createdAt <= at && !unread)
      present.forEach(({ id }) => this.passed.set(id, key))
      return 0
    }
    const digest = await store.claimDigest(bot.id, key, now)
    if (!digest.created) {
      return 0
    }
    const top = chosen.find((proposal) => {
      const goal = goals.find(({ id }) => id === proposal.goalId)
      return goal && goal.cadence.digestAlert && !goalCalibrating(goal, now)
    })
    const alerting = await this.present(bot, digest.id, chosen, top?.id ?? null)
    await this.send(bot, digest.id, await this.digestCard(bot, digest.id, chosen), alerting)
    return chosen.length
  }

  /** Returns the one that alerts as it is now held, with the item its alert opens. */
  private async present(
    bot: Bot,
    digestId: string,
    proposals: readonly StoredGoalProposal[],
    /** The one that may alert, stored before any item exists: a phone sees the item first. */
    alertingId: string | null
  ): Promise<StoredGoalProposal | undefined> {
    const store = this.deps.store()
    // Every item is reserved before the first is made, so a restart knows the whole digest.
    const reserved: StoredGoalProposal[] = []
    for (const proposal of proposals) {
      const held = await store.reserveProposal(proposal.id, digestId, proposal.id === alertingId)
      if (held?.digestId === digestId) {
        reserved.push(held)
      }
    }
    for (const proposal of reserved) {
      await this.deps.carry(bot, proposal)
      await store.proposalPresented(proposal.id, this.deps.now())
    }
    return reserved.find(({ id }) => id === alertingId)
  }
}
