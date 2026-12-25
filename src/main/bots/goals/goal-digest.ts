// Presenting proposals: a morning and an afternoon digest of the best few, and an urgent one by
// itself. Each slot is claimed once and each proposal's item reserved before it exists, so a restart
// at any point finishes what was begun and repeats nothing.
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
    | 'readyForDigest'
    | 'reserveProposal'
    | 'unfinishedPresentations'
    | 'proposalPresented'
    | 'proposalToDigest'
    | 'proposalEvidence'
    | 'listProposals'
    | 'urgentHistory'
    | 'claimDigest'
    | 'digestBegun'
    | 'digestDelivered'
    | 'autoHandled'
  >
  /** Makes the item that carries it; repeatable. */
  carry: (bot: Bot, proposal: StoredGoalProposal) => Promise<unknown>
  /** A quiet card in the Home Chat: no turn, no alert, nothing unread. */
  note: (bot: Bot, card: AgentJournalGoalCardItem) => void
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

export class GoalPresenter {
  constructor(private readonly deps: GoalPresenterDeps) {}

  /** Finishes presentations a restart cut short. */
  async recover(bot: Bot): Promise<void> {
    const store = this.deps.store()
    for (const proposal of await store.unfinishedPresentations(bot.id)) {
      await this.deps.carry(bot, proposal)
      await store.proposalPresented(proposal.id, this.deps.now())
    }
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
        const slot = await store.claimDigest(bot.id, `urgent:${proposal.id}`, now)
        const alerting = await this.present(bot, slot.id, [proposal], proposal.id)
        await store.digestDelivered(slot.id, this.deps.now())
        this.deps.note(
          bot,
          goalUrgentBody({ botId: bot.id, proposal: { id: proposal.id, title: proposal.title } })
        )
        if (alerting) {
          await this.deps.alert(bot, alerting)
        }
        presented += 1
      }
    }
    return presented
  }

  /** The due slot's digest, once. A slot with nothing to say passes in silence. */
  async digest(bot: Bot): Promise<number> {
    const store = this.deps.store()
    const now = this.deps.now()
    const goals = await store.goals(bot.id)
    const slot = botDigestDue(goals, now)
    if (!slot || slot.goalIds.size === 0 || (await store.digestBegun(bot.id, slot.due.key))) {
      return 0
    }
    const chosen = (await store.readyForDigest(bot.id))
      .filter((proposal) => slot.goalIds.has(proposal.goalId))
      .slice(0, GOAL_LIMITS.digestProposals)
    const digest = await store.claimDigest(bot.id, slot.due.key, now)
    if (!digest.created || chosen.length === 0) {
      return 0
    }
    // Read before the digest counts as sent, which is what the next one counts from.
    const handled = await store.autoHandled(bot.id)
    const top = chosen.find((proposal) => {
      const goal = goals.find(({ id }) => id === proposal.goalId)
      return goal && goal.cadence.digestAlert && !goalCalibrating(goal, now)
    })
    const alerting = await this.present(bot, digest.id, chosen, top?.id ?? null)
    this.deps.note(
      bot,
      goalDigestBody({
        botId: bot.id,
        digestId: digest.id,
        proposals: chosen.map(({ id, title }) => ({ id, title })),
        handled: handled.slice(0, 5).map(({ title }) => title),
        handledCount: handled.length
      })
    )
    await store.digestDelivered(digest.id, this.deps.now())
    if (alerting) {
      await this.deps.alert(bot, alerting)
    }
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
