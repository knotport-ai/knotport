// Gets a briefing that was made into its chat: written, alerted once and counted as sent, in an order a
// restart can repeat. A card its chat keeps refusing gives its bots their proposals back.
import type { Bot } from '../../../shared/bot-types'
import { inQuietHours } from '../../../shared/bots/bot-goal-cadence'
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
  /** Names what is on this card, which may be less than its chat got; nothing when nothing is. */
  alert: (superagent: Bot, card: GoalRollupCard) => Promise<void>
  /** Shows a briefing's open proposals in their own bots' chats instead. */
  giveBack: (botIds: readonly string[], rollupId: string) => Promise<void>
  /** Goals of these bots read differently now. */
  changed: (botIds: readonly string[]) => void
  now: () => number
}

export class GoalRollupDelivery {
  constructor(private readonly deps: GoalRollupDeliveryDeps) {}

  async deliver(superagent: Bot, rollup: StoredGoalRollup): Promise<void> {
    const botIds = [...new Set(goalRollupRefs(rollup.card).map(({ botId }) => botId))]
    const taken = await this.deps.note(
      superagent,
      goalRollupBody(rollup.card),
      goalRollupMessageId(rollup.id)
    )
    if (!taken) {
      if (this.deps.now() - rollup.createdAt < DELIVERY_LIMIT_MS) {
        return
      }
      await this.deps.giveBack(botIds, rollup.id)
      // Whatever could not go back yet is only on this card, so it is tried again in a minute.
      if ((await this.deps.store().waitingInRollup(rollup.id)).length > 0) {
        return
      }
    } else if (rollup.alerts) {
      const now = await this.alerting(rollup)
      await this.deps.alert(superagent, { ...rollup.card, ...rollupWith(rollup.card, now) })
    }
    await this.deps.store().rollupDelivered(rollup.id, this.deps.now())
    this.deps.changed([superagent.id, ...botIds])
  }

  /** Those of a card that may alert its owner now: not one that was answered, put off, or whose goal is
   *  paused or in its quiet hours. */
  private async alerting(rollup: StoredGoalRollup): Promise<Set<string>> {
    const store = this.deps.store()
    const found = new Set<string>()
    for (const proposal of await store.waitingInRollup(rollup.id)) {
      const goal = await store.goal(proposal.goalId)
      if (
        goal?.status === 'active' &&
        (proposal.snoozedUntil ?? 0) <= this.deps.now() &&
        (!inQuietHours(goal.cadence, this.deps.now()) ||
          (proposal.urgency === 'urgent' && goal.cadence.urgentDuringQuiet))
      ) {
        found.add(proposal.id)
      }
    }
    return found
  }

  async recover(): Promise<void> {
    const store = this.deps.store()
    const superagent = this.deps.superagent()
    for (const rollup of await store.undeliveredRollups()) {
      if ((await store.waitingInRollup(rollup.id)).length === 0) {
        // All were answered, or went back to their bots, so there is nothing left to say.
        await store.rollupDelivered(rollup.id, this.deps.now())
      } else if (superagent?.id === rollup.botId) {
        await this.deliver(superagent, rollup)
      }
    }
  }
}
