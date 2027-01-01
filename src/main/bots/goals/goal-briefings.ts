// The host's briefings: which bots' proposals go to the Superagent's chat, and what happens to them once
// they no longer do.
import type { Bot } from '../../../shared/bot-types'
import { goalRollupSuperagent, goalRollupTarget } from '../../../shared/bots/bot-goal-rollup'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { writeOnceInChat } from '../bot-chat-status-line'
import { arrangeGoalBriefing } from '../chief-of-staff/goal-briefing-run'
import { itemMove, settleOwedItems } from './goal-briefed-item'
import { endCovered } from './goal-ended-proposals'
import { cannotStart } from './goal-executor'
import { alertGoalBriefing } from './goal-briefing-notice'
import type { GoalPresenter } from './goal-digest'
import type { GoalHost } from './goal-host-reading'
import type { StoredGoalProposal } from './goal-proposal-row'
import { GoalRollupPresenter } from './goal-rollup-presenter'

type GoalBriefingsDeps = {
  host: GoalHost
  digests: GoalPresenter
  /** The bots running now. */
  bots: () => Bot[]
  /** The bot is judging what its goals found. */
  reading: (bot: Bot) => boolean
  /** The bot's goals read differently now. */
  changed: (botId: string) => void
}

export class GoalBriefings {
  private readonly presenter: GoalRollupPresenter
  /** Bots whose proposals stopped going to a briefing, last looked at a minute ago. */
  private left: ReadonlySet<string> = new Set()

  constructor(
    private readonly runtime: KnotportRuntimeService,
    private readonly deps: GoalBriefingsDeps
  ) {
    this.presenter = new GoalRollupPresenter({
      store: () => runtime.goals,
      digests: deps.digests,
      superagent: () => goalRollupSuperagent(deps.bots()),
      sources: () => deps.bots().filter((bot) => this.superagentOf(bot) !== null),
      reading: deps.reading,
      mayStart: (proposal) => cannotStart(proposal, runtime.bots.list()) === null,
      endCovered: async () => (await endCovered(runtime)).forEach(deps.changed),
      move: (proposal) => itemMove(runtime, proposal),
      note: (bot, card, id) => writeOnceInChat(bot.chatSessionId ?? undefined, card, id),
      alert: (bot, card, urgency) => alertGoalBriefing(runtime, bot, card, urgency),
      arrange: (bot, slot, proposals) =>
        arrangeGoalBriefing(runtime, deps.host, bot, slot, proposals),
      giveBack: async (botIds, rollupId) => {
        for (const bot of deps.bots().filter(({ id }) => botIds.includes(id))) {
          await this.giveBack(bot, rollupId)
        }
      },
      settleItems: () => settleOwedItems(runtime),
      changed: (botIds) => botIds.forEach(deps.changed),
      hours: runtime.attention?.goalHours,
      now: Date.now
    })
  }

  /** The Superagent whose briefing shows this bot's proposals; null when its own chat does. */
  superagentOf(bot: Bot): Bot | null {
    return goalRollupTarget(bot, this.runtime.bots.list())
  }

  /** One urgent proposal by itself, in the briefing's chat; false once the day has had its few. */
  urgent(superagent: Bot, proposal: StoredGoalProposal): Promise<boolean> {
    return this.presenter.urgent(superagent, proposal)
  }

  async brief(): Promise<void> {
    if (isHostShuttingDown()) {
      return
    }
    try {
      await this.presenter.brief()
    } catch (error) {
      console.warn('[goals] a briefing could not be made', error)
    }
  }

  /** What was left from the minute before: bots that no longer report here, and cards still unsent. */
  async recover(): Promise<void> {
    await this.leave()
    await this.presenter.recover()
  }

  /** A bot that reports to no Superagent any more shows its open proposals itself again. Only from
   *  the second minute on: its Superagent may be between two chats. */
  private async leave(): Promise<void> {
    const briefed = new Set(await this.runtime.goals.briefedBots())
    const gone = this.deps.bots().filter((bot) => briefed.has(bot.id) && !this.superagentOf(bot))
    for (const bot of gone.filter(({ id }) => this.left.has(id))) {
      await this.giveBack(bot, null)
    }
    this.left = new Set(gone.map(({ id }) => id))
  }

  private async giveBack(bot: Bot, rollupId: string | null): Promise<void> {
    // First, what the items they came from still owe: an answer given there already counts.
    ;(await settleOwedItems(this.runtime)).forEach(this.deps.changed)
    if ((await this.runtime.goals.returnFromRollup(bot.id, rollupId)) > 0) {
      await this.deps.digests.recover(bot)
      this.deps.changed(bot.id)
    }
  }
}
