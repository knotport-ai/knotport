// Gets a briefing that was made into its chat: written, alerted once and counted as sent, in an order a
// restart can repeat. A card its chat keeps refusing gives its bots their proposals back.
import type { Bot } from '../../../shared/bot-types'
import { OWN_GOAL_HOURS, type GoalHours } from '../../../shared/attention/quiet-hours'
import type { AgentJournalGoalCardItem } from '../../../shared/bots/bot-goal-cards'
import {
  goalRollupBody,
  goalRollupMessageId,
  goalRollupRefs,
  type GoalRollupCard
} from '../../../shared/bots/bot-goal-rollup-cards'
import { rollupWith } from './goal-rollup-plan'
import type { StoredGoalRollup } from './goal-rollup-store'
import type { GoalStoreRemote } from './goal-store-ops'

/** How long a card its chat would not take is tried again. */
const DELIVERY_LIMIT_MS = 30 * 60 * 1000

export type GoalRollupDeliveryDeps = {
  store: () => Pick<
    GoalStoreRemote,
    'goal' | 'rollupDelivered' | 'undeliveredRollups' | 'waitingInRollup'
  >
  superagent: () => Bot | null
  /** A quiet card in the Superagent's chat, repeatable by its id. False when the chat did not take it. */
  note: (superagent: Bot, card: AgentJournalGoalCardItem, id: string) => Promise<boolean>
  /** Names what is on this card, which may be less than its chat got; nothing when nothing is. Answers
   *  once it went out or waits on disk; false when it could do neither, and is to be tried again. */
  alert: (superagent: Bot, card: GoalRollupCard, urgency: GoalBriefingUrgency) => Promise<boolean>
  /** Shows a briefing's open proposals in their own bots' chats instead. */
  giveBack: (botIds: readonly string[], rollupId: string) => Promise<void>
  /** Goals of these bots read differently now. */
  changed: (botIds: readonly string[]) => void
  /** When goals keep quiet. Without it, by their own hours alone. */
  hours?: GoalHours
  now: () => number
}

/** What an alert for a briefing takes from the proposals it is for. */
export type GoalBriefingUrgency = {
  /** When each that stops being news does, and by when to tell its owner of it, by its id. */
  deadlines: ReadonlyMap<string, { deadlineAt: number; tellBy: number }>
  /** Its owner wants to hear one of them even in quiet hours. */
  ownerAsked?: boolean
}

export class GoalRollupDelivery {
  /** Cards their chat took, whose alert is still owed: what is tried again then is only that. */
  private readonly written = new Set<string>()

  constructor(private readonly deps: GoalRollupDeliveryDeps) {}

  async deliver(superagent: Bot, rollup: StoredGoalRollup): Promise<void> {
    const botIds = [...new Set(goalRollupRefs(rollup.card).map(({ botId }) => botId))]
    const taken =
      this.written.has(rollup.id) ||
      (await this.deps.note(
        superagent,
        goalRollupBody(rollup.card),
        goalRollupMessageId(rollup.id)
      ))
    if (!taken) {
      if (this.deps.now() - rollup.createdAt < DELIVERY_LIMIT_MS) {
        return
      }
      await this.deps.giveBack(botIds, rollup.id)
      // Whatever could not go back yet is only on this card, so it is tried again in a minute.
      if ((await this.deps.store().waitingInRollup(rollup.id)).length > 0) {
        return
      }
    } else {
      this.written.add(rollup.id)
    }
    if (!taken || !rollup.alerts || (await this.alert(superagent, rollup))) {
      await this.delivered(rollup.id)
    }
    this.deps.changed([superagent.id, ...botIds])
  }

  private async alert(superagent: Bot, rollup: StoredGoalRollup): Promise<boolean> {
    const { ids, ...urgency } = await this.alerting(rollup)
    const card = { ...rollup.card, ...rollupWith(rollup.card, ids) }
    return this.deps.alert(superagent, card, urgency)
  }

  private async delivered(id: string): Promise<void> {
    await this.deps.store().rollupDelivered(id, this.deps.now())
    this.written.delete(id)
  }

  /** Those of a card that may alert its owner now: not one that was answered, put off, or whose goal is
   *  paused or in quiet hours of its own. One the owner sleeps through is sent on, and waits outside. */
  private async alerting(
    rollup: StoredGoalRollup
  ): Promise<GoalBriefingUrgency & { ids: Set<string> }> {
    const store = this.deps.store()
    const { silent, tellBy } = this.deps.hours ?? OWN_GOAL_HOURS
    const ids = new Set<string>()
    const deadlines = new Map<string, { deadlineAt: number; tellBy: number }>()
    let ownerAsked = false
    const now = this.deps.now()
    for (const proposal of await store.waitingInRollup(rollup.id)) {
      const goal = await store.goal(proposal.goalId)
      const asked = proposal.urgency === 'urgent' && goal?.cadence.urgentDuringQuiet === true
      if (
        goal?.status === 'active' &&
        (proposal.snoozedUntil ?? 0) <= now &&
        (!silent(goal.cadence, now, { as: 'briefings' }) || asked)
      ) {
        ids.add(proposal.id)
        ownerAsked ||= asked
        const { expiresAt: deadlineAt } = proposal
        if (deadlineAt !== null) {
          deadlines.set(proposal.id, {
            deadlineAt,
            tellBy: tellBy(goal.cadence, now, deadlineAt, 'briefings')
          })
        }
      }
    }
    return { ids, deadlines, ownerAsked }
  }

  async recover(): Promise<void> {
    const store = this.deps.store()
    const superagent = this.deps.superagent()
    for (const rollup of await store.undeliveredRollups()) {
      if ((await store.waitingInRollup(rollup.id)).length === 0) {
        // All were answered, or went back to their bots, so there is nothing left to say.
        await this.delivered(rollup.id)
      } else if (superagent?.id === rollup.botId) {
        await this.deliver(superagent, rollup)
      }
    }
  }
}
