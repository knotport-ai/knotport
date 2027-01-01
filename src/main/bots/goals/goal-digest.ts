// Presenting proposals: a morning and an afternoon digest of the best few, and an urgent one by
// itself. Each slot is claimed once and each proposal's item reserved before it exists, and its card
// has the slot's own id, so a restart at any point finishes what was begun and repeats nothing.
import type { Bot } from '../../../shared/bot-types'
import {
  OWN_GOAL_HOURS,
  type GoalHours,
  type GoalNews
} from '../../../shared/attention/quiet-hours'
import {
  goalDigestBody,
  goalUrgentBody,
  type AgentJournalGoalCardItem
} from '../../../shared/bots/bot-goal-cards'
import { GOAL_LIMITS, goalCalibrating } from '../../../shared/bots/bot-goals'
import { goalBudgetDayStart } from './goal-triage-admission'
import { botDigestDue, urgentCardBudget, type GoalDigestDraft } from './goal-digest-slot'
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
    | 'releaseProposal'
    | 'unfinishedPresentations'
    | 'proposal'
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
    | 'takeUrgentCard'
  >
  /** Whether the bot that would start on it could now. Nothing is brought that nobody could start. */
  mayStart: (proposal: StoredGoalProposal) => boolean
  /** Ends what something open already does, before anything is brought. */
  endCovered: () => Promise<void>
  /** Makes the item that carries it; repeatable. False when its bot can't start on it any more. */
  carry: (proposal: StoredGoalProposal) => Promise<boolean>
  /** A quiet card in the Home Chat: no turn, no alert, nothing unread. Repeatable by its id. False
   *  when the chat did not take it. */
  note: (bot: Bot, card: AgentJournalGoalCardItem, id: string) => Promise<boolean>
  /** Answers once the alert went out or waits on disk, so a card is written off only after its alert.
   *  False when it could do neither, and is to be tried again. */
  alert: (proposal: StoredGoalProposal) => Promise<boolean>
  /** Closes the item of one that ended while that item was being made. */
  drop: (proposal: StoredGoalProposal) => Promise<void>
  /** When goals keep quiet. Without it, by their own hours alone. */
  hours?: GoalHours
  now: () => number
}

const URGENT_SLOT = 'urgent:'
const refOf = ({ id, title }: StoredGoalProposal): { id: string; title: string } => ({ id, title })

export class GoalPresenter {
  /** The last slot each goal was heard in and had nothing for. Kept in memory: after a restart a
   *  slot is only heard again, which brings what came since a little early. */
  private readonly passed = new Map<string, string>()
  private readonly turns = new Map<string, Promise<void>>()
  /** Cards their chat took, whose alert is still owed: what is tried again then is only that. */
  private readonly written = new Set<string>()

  private readonly hours: GoalHours

  constructor(private readonly deps: GoalPresenterDeps) {
    this.hours = deps.hours ?? OWN_GOAL_HOURS
  }

  /** This slot came and the goal had nothing for it, so its later news waits for the next one. */
  passedQuietly(goalId: string, slotKey: string): boolean {
    return this.passed.get(goalId) === slotKey
  }

  /** Finishes presentations a restart, or a chat that took no card, cut short, and the card and alert
   *  each still owes. True when it finished any. */
  recover(bot: Bot): Promise<boolean> {
    return this.inTurn(bot, () => this.finish(bot))
  }

  private async finish(bot: Bot): Promise<boolean> {
    let finished = false
    const store = this.deps.store()
    for (const proposal of await store.unfinishedPresentations(bot.id)) {
      await this.show(proposal)
      finished = true
    }
    for (const { id, slot } of await store.unsentDigests(bot.id)) {
      const held = await store.listProposals(bot.id, { digestId: id })
      const waiting = held.filter(({ state }) => state === 'presented')
      if (waiting.length === 0) {
        // All were answered or ran out meanwhile, so there is nothing left to say.
        await this.delivered(id)
        continue
      }
      const alerting = waiting.find(({ alerts }) => alerts)
      const goal = alerting ? await store.goal(alerting.goalId) : null
      const mayAlert =
        goal?.status === 'active' &&
        (!this.hours.silent(goal.cadence, this.deps.now(), { as: 'questions' }) ||
          (alerting?.urgency === 'urgent' && goal.cadence.urgentDuringQuiet))
      const sent = await this.send(
        bot,
        id,
        slot.startsWith(URGENT_SLOT)
          ? goalUrgentBody({ botId: bot.id, proposal: refOf(waiting[0]!) })
          : await this.digestCard(bot, id, held),
        mayAlert ? alerting : undefined
      )
      finished ||= sent
    }
    return finished
  }

  /** What every presentation ends with, in an order a restart can repeat: the card is written once
   *  under the slot's id, and the slot counts as sent last. A card the chat would not take stays
   *  unsent, alert and all, and so does one whose alert failed: `recover` tries it again within the
   *  minute. */
  private async send(
    bot: Bot,
    digestId: string,
    card: AgentJournalGoalCardItem,
    alerting: StoredGoalProposal | undefined
  ): Promise<boolean> {
    if (
      !this.written.has(digestId) &&
      !(await this.deps.note(bot, card, `goal-card:${digestId}`))
    ) {
      return false
    }
    this.written.add(digestId)
    if (alerting && !(await this.deps.alert(alerting))) {
      return false
    }
    await this.delivered(digestId)
    return true
  }

  private async delivered(digestId: string): Promise<void> {
    await this.deps.store().digestDelivered(digestId, this.deps.now())
    this.written.delete(digestId)
  }

  /** One presentation of a bot's at a time, so what one has begun is never another's to finish. */
  private inTurn<T>(bot: Bot, present: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(bot.id) ?? Promise.resolve()).then(present)
    this.turns.set(
      bot.id,
      turn.then(
        () => undefined,
        () => undefined
      )
    )
    return turn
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

  /** Urgent proposals waiting on the host's review. `show` presents one that may interrupt, and says
   *  whether it did. */
  async urgent(
    bot: Bot,
    as: GoalNews['as'] = 'questions',
    show = (proposal: StoredGoalProposal): Promise<boolean> =>
      this.inTurn(bot, () => this.showUrgent(bot, proposal))
  ): Promise<number> {
    let presented = 0
    const store = this.deps.store()
    const now = this.deps.now()
    const waiting = (await store.listProposals(bot.id, { states: ['candidate'] })).filter(
      (proposal) => proposal.digestId === null && this.deps.mayStart(proposal)
    )
    for (const proposal of waiting) {
      const goal = await store.goal(proposal.goalId)
      if (!goal) {
        continue
      }
      const review = reviewUrgentProposal(
        goal,
        proposal,
        await store.proposalEvidence(proposal.id),
        await store.urgentHistory(goal.id, goalBudgetDayStart(now), now),
        now,
        as,
        this.hours
      )
      if (review.verdict === 'digest') {
        await store.proposalToDigest(proposal.id)
      } else if (review.verdict === 'present') {
        presented += (await show(proposal)) ? 1 : 0
      }
    }
    return presented
  }

  /** In the bot's own chat, while this computer's day has an urgent card left; otherwise it waits for
   *  the digest like the rest. */
  private async showUrgent(bot: Bot, proposal: StoredGoalProposal): Promise<boolean> {
    const store = this.deps.store()
    const now = this.deps.now()
    await this.deps.endCovered()
    if ((await store.proposal(proposal.id))?.state !== 'candidate') {
      return false
    }
    if (!(await store.takeUrgentCard(proposal.id, urgentCardBudget(now), now))) {
      await store.proposalToDigest(proposal.id)
      return false
    }
    const slot = await store.claimDigest(bot.id, `${URGENT_SLOT}${proposal.id}`, now)
    const { shown, alerting } = await this.present(slot.id, [proposal], proposal.id)
    if (shown.length === 0) {
      await this.delivered(slot.id)
      return false
    }
    const card = goalUrgentBody({ botId: bot.id, proposal: refOf(proposal) })
    await this.send(bot, slot.id, card, alerting)
    return true
  }

  /** What the slot in force at `at` would bring; null when none is, or it was spent. */
  async due(bot: Bot, as: GoalNews['as'], at = this.deps.now()): Promise<GoalDigestDraft | null> {
    const store = this.deps.store()
    const goals = await store.goals(bot.id)
    const slot = botDigestDue(goals, at, as, this.hours)
    if (!slot || slot.goalIds.size === 0 || (await store.digestBegun(bot.id, slot.due.key))) {
      return null
    }
    const { key } = slot.due
    const heard = goals.filter(({ id }) => slot.goalIds.has(id) && !this.passedQuietly(id, key))
    const chosen = (await store.readyForDigest(bot.id))
      .filter(
        (proposal) => heard.some(({ id }) => id === proposal.goalId) && this.deps.mayStart(proposal)
      )
      .slice(0, GOAL_LIMITS.digestProposals)
    const top = chosen.find((proposal) => {
      const goal = heard.find(({ id }) => id === proposal.goalId)
      return goal && goal.cadence.digestAlert && !goalCalibrating(goal, at)
    })
    return { key, at: slot.due.at, goals: heard, chosen, alertingId: top?.id ?? null }
  }

  /** The slot came and the bot had nothing for it. */
  async pass(bot: Bot, { key, at, goals }: GoalDigestDraft): Promise<void> {
    // Findings it was to read may still wait, for room or for a run to be tried again.
    const unread = (await this.deps.store().pendingFindings(bot.id)).some(
      ({ firstSeenAt }) => firstSeenAt <= at
    )
    const present = goals.filter(({ createdAt }) => createdAt <= at && !unread)
    present.forEach(({ id }) => this.passed.set(id, key))
  }

  /** The due slot's digest, once. With nothing to say none is begun, so a goal made later in the slot,
   *  or one its quiet hours held back, still brings its first proposals today. */
  digest(bot: Bot): Promise<number> {
    return this.inTurn(bot, () => this.showDigest(bot))
  }

  private async showDigest(bot: Bot): Promise<number> {
    const store = this.deps.store()
    if (!(await this.due(bot, 'questions'))) {
      return 0
    }
    await this.deps.endCovered()
    const draft = await this.due(bot, 'questions')
    if (!draft) {
      return 0
    }
    const { key, chosen, alertingId } = draft
    if (chosen.length === 0) {
      await this.pass(bot, draft)
      return 0
    }
    const digest = await store.claimDigest(bot.id, key, this.deps.now())
    if (!digest.created) {
      return 0
    }
    const { shown, alerting } = await this.present(digest.id, chosen, alertingId)
    if (shown.length === 0) {
      await this.delivered(digest.id)
      return 0
    }
    await this.send(bot, digest.id, await this.digestCard(bot, digest.id, shown), alerting)
    return shown.length
  }

  /** What was shown, and the one that alerts as it is now held, with the item its alert opens. */
  private async present(
    digestId: string,
    proposals: readonly StoredGoalProposal[],
    /** The one that may alert, stored before any item exists: a phone sees the item first. */
    alertingId: string | null
  ): Promise<{ shown: StoredGoalProposal[]; alerting: StoredGoalProposal | undefined }> {
    const store = this.deps.store()
    // Every item is reserved before the first is made, so a restart knows the whole digest.
    const reserved: StoredGoalProposal[] = []
    for (const proposal of proposals) {
      const held = await store.reserveProposal(proposal.id, digestId, proposal.id === alertingId)
      if (held?.digestId === digestId) {
        reserved.push(held)
      }
    }
    const shown: StoredGoalProposal[] = []
    for (const proposal of reserved) {
      if (await this.show(proposal)) {
        shown.push(proposal)
      }
    }
    return { shown, alerting: shown.find(({ id }) => id === alertingId) }
  }

  /** Makes the item that asks for it. False when its bot can't start on it any more, so it waits for a
   *  later digest, or when its goal ended meanwhile: that item then asks for nothing, so it goes too. */
  private async show(proposal: StoredGoalProposal): Promise<boolean> {
    if (!(await this.deps.carry(proposal))) {
      await this.deps.store().releaseProposal(proposal.id)
      return false
    }
    const shown = await this.deps.store().proposalPresented(proposal.id, this.deps.now())
    if (!shown) {
      await this.deps.drop(proposal)
    }
    return shown
  }
}
