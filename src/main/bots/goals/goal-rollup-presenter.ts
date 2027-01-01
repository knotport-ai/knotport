// Briefings: what every bot proposed, once in the morning and once in the afternoon, on one card in
// the Superagent's chat. The proposals are taken and the card made in one write, and the card has the
// briefing's own id, so a restart at any point finishes what was begun and repeats nothing. A triage
// run may arrange a longer one ahead of its slot. The card goes out on time either way: without an
// arrangement by then, in the host's own order.
import type { Bot } from '../../../shared/bot-types'
import { OWN_GOAL_HOURS } from '../../../shared/attention/quiet-hours'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import type { GoalItemMove } from './goal-briefed-item'
import type { GoalPresenter } from './goal-digest'
import { urgentCardBudget, type GoalDigestDraft } from './goal-digest-slot'
import type { StoredGoalProposal } from './goal-proposal-row'
import { GoalRollupDelivery, type GoalRollupDeliveryDeps } from './goal-rollup-delivery'
import {
  briefingKindAt,
  rollupList,
  rollupOrder,
  type GoalRollupDraft,
  type GoalRollupVerdict
} from './goal-rollup-plan'
import { URGENT_ROLLUP_SLOT } from './goal-rollup-store'
import type { GoalStoreRemote } from './goal-store-ops'

const MINUTE_MS = 60 * 1000
/** A longer briefing is arranged this long before its slot. */
export const ARRANGE_LEAD_MS = 15 * MINUTE_MS
/** The longest the run arranging it may take. */
export const ARRANGE_LIMIT_MS = 4 * MINUTE_MS
/** The slot of a Superagent's first briefing when none is due: what already waited in other chats. */
const FIRST_SLOT = 'first'

/** What asking the Superagent brought: an order, nothing it could use, or no room to ask now. */
export type GoalArrangement = GoalRollupVerdict | null | 'no_room'

export type GoalRollupDeps = Omit<GoalRollupDeliveryDeps, 'store'> & {
  store: () => Pick<
    GoalStoreRemote,
    | 'autoHandled'
    | 'briefedProposals'
    | 'briefedWaiting'
    | 'everRolledUp'
    | 'goal'
    | 'openRollup'
    | 'proposalToDigest'
    | 'rollupBegun'
    | 'rollupCandidates'
    | 'rollupDelivered'
    | 'undeliveredRollups'
    | 'waitingInRollup'
  >
  digests: Pick<GoalPresenter, 'due' | 'pass'>
  /** The running bots whose proposals it shows, itself among them. */
  sources: () => Bot[]
  /** The bot is judging what its goals found. */
  reading: (bot: Bot) => boolean
  /** Whether the bot that would start on it could now. */
  mayStart: (proposal: StoredGoalProposal) => boolean
  /** Ends what something open already does, before a card brings it. */
  endCovered: () => Promise<void>
  /** Whether the item that carries a proposal may give it up, and how that item stands now. */
  move: (proposal: StoredGoalProposal) => Promise<GoalItemMove>
  arrange: (
    superagent: Bot,
    slot: string,
    proposals: readonly StoredGoalProposal[]
  ) => Promise<GoalArrangement>
  /** Closes and makes the items that briefings and their answers still owe. Returns the bots whose
   *  goals read differently now. */
  settleItems: () => Promise<string[]>
}

type Source = { bot: Bot; draft: GoalDigestDraft }
type Slot = Pick<GoalDigestDraft, 'key' | 'at'>
type Arranged = { slot: string; verdict?: GoalRollupVerdict | null }
type Candidates = {
  proposals: StoredGoalProposal[]
  itemVersions: Record<string, number>
}

const latest = (sources: readonly Source[]): Slot | undefined =>
  sources.toSorted((a, b) => b.draft.at - a.draft.at)[0]?.draft

export class GoalRollupPresenter {
  private arranged: Arranged | null = null
  private going: Promise<void> | null = null
  private again = false

  private readonly delivery: GoalRollupDelivery

  constructor(private readonly deps: GoalRollupDeps) {
    this.delivery = new GoalRollupDelivery(deps)
  }

  /** Writes the cards a restart, or a chat that would not take one, left unsent. */
  recover(): Promise<void> {
    return this.delivery.recover()
  }

  /** The due briefing, if there is one. Called again while at work, it looks once more after. */
  brief(): Promise<void> {
    if (this.going) {
      this.again = true
      return this.going
    }
    this.going = (async () => {
      try {
        do {
          this.again = false
          try {
            await this.look()
          } finally {
            // Answers are carried out whether or not a card could be made.
            this.deps.changed(await this.deps.settleItems())
          }
        } while (this.again)
      } finally {
        this.going = null
      }
    })()
    return this.going
  }

  private async look(): Promise<void> {
    const superagent = this.deps.superagent()
    if (!superagent) {
      return
    }
    const slot = latest(await this.sourcesAt(this.deps.now()))
    if (!slot) {
      await this.first(superagent)
      await this.arrangeAhead(superagent)
      return
    }
    if (await this.deps.store().rollupBegun(superagent.id, slot.key)) {
      return
    }
    await this.deps.endCovered()
    // Read only now: what just ended is not among what each bot would bring.
    const sources = await this.sourcesAt(this.deps.now())
    const taken = await this.candidates(superagent, sources)
    if (taken.proposals.length === 0) {
      for (const { bot, draft } of sources) {
        await this.deps.digests.pass(bot, draft)
      }
      return
    }
    const verdict = this.arranged?.slot === slot.key ? (this.arranged.verdict ?? null) : null
    await this.open(superagent, slot.key, taken, verdict, sources)
    this.arranged = null
  }

  private async sourcesAt(at: number): Promise<Source[]> {
    const found: Source[] = []
    for (const bot of this.deps.sources()) {
      const draft = await this.deps.digests.due(bot, 'briefings', at)
      if (draft && draft.goals.length > 0) {
        found.push({ bot, draft })
      }
    }
    return found
  }

  /** What the briefing takes: each bot's best few, what older cards and items still carry, and what
   *  its owner put off until now. */
  private async candidates(superagent: Bot, sources: readonly Source[]): Promise<Candidates> {
    const bots = this.deps.sources()
    const { standing, woken } = await this.deps.store().rollupCandidates(
      superagent.id,
      bots.map(({ id }) => id),
      this.deps.now()
    )
    const urgentDirect = new Set(bots.flatMap((bot) => (bot.goalUrgentDirect ? bot.id : [])))
    const all = [...sources.flatMap(({ draft }) => draft.chosen), ...woken].filter(
      this.deps.mayStart
    )
    const itemVersions: Record<string, number> = {}
    for (const proposal of standing) {
      // Urgent ones its owner asked to get from the bot itself stay in that chat.
      if (
        (proposal.urgency === 'urgent' && urgentDirect.has(proposal.botId)) ||
        !this.deps.mayStart(proposal)
      ) {
        continue
      }
      const { may, version } = await this.deps.move(proposal)
      if (may) {
        all.push(proposal)
        if (version !== null) {
          itemVersions[proposal.id] = version
        }
      }
    }
    return { proposals: rollupOrder(all).slice(0, GOAL_LIMITS.rollupProposals), itemVersions }
  }

  /** Begins the slot's one run, unless there is too little to arrange. */
  private arrange(superagent: Bot, { key }: Slot, taken: readonly StoredGoalProposal[]): void {
    if (this.arranged?.slot === key || taken.length <= GOAL_LIMITS.rollupUntriaged) {
      return
    }
    const arranged: Arranged = { slot: key }
    this.arranged = arranged
    void this.deps
      .arrange(superagent, key, taken)
      .catch((error: unknown) => {
        console.warn('[goals] a briefing could not be arranged', error)
        return null
      })
      .then((verdict) => {
        if (verdict !== 'no_room') {
          arranged.verdict = verdict
        } else if (this.arranged === arranged) {
          // There may be room for another try before the slot.
          this.arranged = null
        }
      })
  }

  private async arrangeAhead(superagent: Bot): Promise<void> {
    const at = this.deps.now() + ARRANGE_LEAD_MS
    const sources = (await this.sourcesAt(at)).filter(({ draft }) => draft.at > this.deps.now())
    const slot = latest(sources)
    if (
      slot &&
      !sources.some(({ bot }) => this.deps.reading(bot)) &&
      !(await this.deps.store().rollupBegun(superagent.id, slot.key))
    ) {
      this.arrange(superagent, slot, (await this.candidates(superagent, sources)).proposals)
    }
  }

  /** A new Superagent's first briefing gathers what already waits elsewhere without a slot of its own. */
  private async first(superagent: Bot): Promise<void> {
    const store = this.deps.store()
    if (await store.everRolledUp(superagent.id)) {
      return
    }
    await this.deps.endCovered()
    const { proposals, itemVersions } = await this.candidates(superagent, [])
    const { quiet } = this.deps.hours ?? OWN_GOAL_HOURS
    const awake: StoredGoalProposal[] = []
    for (const proposal of proposals) {
      const goal = await store.goal(proposal.goalId)
      if (goal && !quiet(goal.cadence, this.deps.now(), { as: 'briefings' })) {
        awake.push(proposal)
      }
    }
    if (awake.length > 0) {
      await this.open(superagent, FIRST_SLOT, { proposals: awake, itemVersions }, null, [])
    }
  }

  private async open(
    superagent: Bot,
    slot: string,
    { proposals: taken, itemVersions }: Candidates,
    verdict: GoalRollupVerdict | null,
    sources: readonly Source[]
  ): Promise<void> {
    const store = this.deps.store()
    const now = this.deps.now()
    // Read before the card is made: what each bot handled is counted from its last digest.
    const handled: string[] = []
    for (const { bot } of sources) {
      handled.push(...(await store.autoHandled(bot.id)).map(({ title }) => title))
    }
    const listed = new Set(taken.map(({ id }) => id))
    const again = (await store.briefedProposals(superagent.id)).filter(({ id }) => listed.has(id))
    const draft: GoalRollupDraft = {
      botId: superagent.id,
      briefing: briefingKindAt(now),
      ...rollupList(taken, this.nameOf(), verdict),
      waiting: Math.max(0, (await store.briefedWaiting(superagent.id, now)) - again.length),
      handled: handled.slice(0, 5),
      handledCount: handled.length
    }
    const rollup = await store.openRollup(
      {
        botId: superagent.id,
        slot,
        sessionId: superagent.chatSessionId,
        alerts: sources.some(({ draft: { alertingId } }) => alertingId !== null),
        draft,
        standsFor: sources.map(({ bot, draft: { key } }) => ({ botId: bot.id, slot: key })),
        itemVersions
      },
      now
    )
    if (rollup) {
      await this.delivery.deliver(superagent, rollup)
    }
  }

  private nameOf(): (botId: string) => string {
    const names = new Map(this.deps.sources().map(({ id, name }) => [id, name]))
    return (botId) => names.get(botId) ?? ''
  }

  /** One urgent proposal by itself, sooner than the briefing. Past the day's few it joins one. */
  async urgent(superagent: Bot, proposal: StoredGoalProposal): Promise<boolean> {
    const store = this.deps.store()
    const now = this.deps.now()
    await this.deps.endCovered()
    const rollup = await store.openRollup(
      {
        botId: superagent.id,
        slot: `${URGENT_ROLLUP_SLOT}${proposal.id}`,
        sessionId: superagent.chatSessionId,
        alerts: true,
        draft: {
          botId: superagent.id,
          briefing: 'urgent',
          ...rollupList([proposal], this.nameOf(), null),
          waiting: 0,
          handled: [],
          handledCount: 0
        },
        standsFor: [],
        urgentBudget: urgentCardBudget(now)
      },
      now
    )
    if (!rollup) {
      await store.proposalToDigest(proposal.id)
      return false
    }
    await this.delivery.deliver(superagent, rollup)
    return true
  }
}
