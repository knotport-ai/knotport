// The runtime's goals: probes, triage, preparation and digests on the automation scheduler's minute,
// and what other parts of Knotport tell them.
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type {
  ConnectorDelivery,
  ConnectorTrigger
} from '../../../shared/connectors/connector-cloud-contract'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { writeOnceInChat } from '../bot-chat-status-line'
import { startBotSession } from '../start-bot-session'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { botMessageBody } from '../bot-run-message-body'
import { randomUUID } from 'node:crypto'
import { GoalBriefings } from './goal-briefings'
import {
  buildGoalTriggers,
  goalFindingsOfDelivery,
  isGoalAutomationId,
  type OwnedGoalProbe
} from './goal-connector-triggers'
import { GoalPresenter } from './goal-digest'
import { goalPreferences } from './goal-feedback-memory'
import { GoalHost } from './goal-host-reading'
import { goalHostAdapters } from './goal-host-adapters'
import { goalHostPrep } from './goal-host-prep'
import { openSuggestions, syncDefaultGoal } from './goal-look-around-migration'
import { GoalPrepDispatcher } from './goal-prep-dispatch'
import { GoalProbeRunner } from './goal-probe-runner'
import { alertProposal, carryProposal, closeProposalItem } from './goal-proposal-item'
import {
  closeAbandonedGoalRuns,
  goalRunPower,
  runGoalReading,
  runGoalSession
} from './goal-run-session'
import type { GoalStoreRemote } from './goal-store-ops'
import { settleProposalsOfItems } from './goal-item-settlement'
import { admitGoalTriage, goalBudgetDayStart } from './goal-triage-admission'
import { GoalTriageRunner, type GoalTriageOutcome } from './goal-triage-runner'

const TRIAGE_LIMIT_MS = 10 * 60 * 1000
const PREP_LIMIT_MS = 45 * 60 * 1000
const DECAY_EVERY_MS = 60 * 60 * 1000

type TriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>

export class GoalEngine {
  readonly probes: GoalProbeRunner
  readonly triage: GoalTriageRunner
  readonly prep: GoalPrepDispatcher
  readonly presenter: GoalPresenter
  readonly briefings: GoalBriefings
  private active: OwnedGoalProbe[] = []
  private readonly triggerListeners = new Set<() => void>()
  private readonly host: GoalHost
  private started: Promise<void> | null = null
  private ticking = false
  /** Bots being judged and presented for now; the next minute waits for them. */
  private readonly working = new Set<string>()
  private decayedAt = 0

  constructor(private readonly runtime: KnotportRuntimeService) {
    this.host = new GoalHost(runtime)
    const store = (): GoalStoreRemote => runtime.goals
    const now = Date.now
    this.probes = new GoalProbeRunner({
      store,
      adapters: goalHostAdapters(runtime),
      bots: () => new Set(this.bots().map((bot) => bot.id)),
      found: (botId) => this.changed(botId),
      now
    })
    this.triage = new GoalTriageRunner({
      store,
      reading: (bot) => this.host.reading(bot),
      busy: (bot) => this.host.busy(bot),
      passedQuietly: (goalId, slotKey) => this.presenter.passedQuietly(goalId, slotKey),
      run: (bot, run) => runGoalReading(runtime, bot, run, TRIAGE_LIMIT_MS),
      preferences: (bot) => goalPreferences(runtime, bot),
      suggestionFacts: (bot) => this.host.suggestionFacts(bot),
      now
    })
    this.prep = new GoalPrepDispatcher({
      store,
      ...goalHostPrep(runtime),
      mayRun: async (bot) =>
        admitGoalTriage('delta', {
          ...(await this.host.reading(bot)),
          busy: this.host.busy(bot),
          runsToday: { total: 0, urgent: 0 },
          coolingDown: false,
          lastChance: false
        }).admit,
      run: (bot, run) =>
        runGoalSession(runtime, bot, {
          sessionId: run.sessionId,
          limitMs: PREP_LIMIT_MS,
          start: async (gates) => {
            const clientMessageId = randomUUID()
            await startBotSession(runtime, bot, {
              sessionId: run.sessionId,
              message: { text: run.text, clientMessageId },
              background: true,
              userConversationName: run.title,
              actsFor: { actsFor: [...OWNER_ACTS_FOR] },
              refuseDuringShutdown: true,
              explicitAgent: true,
              ...(run.worktree ? { worktree: `id:${run.worktree.id}` } : {}),
              ...gates
            })
            return {
              sessionId: run.sessionId,
              clientMessageId,
              fingerprint: agentSessionSendBodyFingerprint(run.sessionId, botMessageBody(run.text))
            }
          }
        }),
      now
    })
    this.presenter = new GoalPresenter({
      store,
      carry: (bot, proposal) => carryProposal(runtime, bot, proposal),
      note: (bot, card, id) => writeOnceInChat(bot.chatSessionId ?? undefined, card, id),
      alert: (bot, proposal) => alertProposal(runtime, bot, proposal),
      drop: (proposal) => closeProposalItem(runtime, proposal, 'withdrawn'),
      now
    })
    this.briefings = new GoalBriefings(runtime, {
      host: this.host,
      digests: this.presenter,
      bots: () => this.bots(),
      reading: (bot) => this.triage.isRunning(bot.id),
      changed: (botId) => this.changed(botId)
    })
    runtime.botItems.ownerWatch.onChanged((uids) => {
      void settleProposalsOfItems(runtime, uids)
        .then((botIds) => botIds.forEach((botId) => this.changed(botId)))
        .catch((error: unknown) => console.warn('[goals] reading an answered item failed', error))
    })
  }

  private bots(): Bot[] {
    return this.runtime.bots.enabled() ? this.runtime.bots.list().filter((bot) => !bot.paused) : []
  }

  /** What changed for a bot changed for the Superagent that counts its proposals too. */
  changed(botId: string): void {
    const bot = this.runtime.bots.list().find(({ id }) => id === botId)
    const superagent = bot && this.briefings.superagentOf(bot)
    this.runtime.notifyBotsChanged({
      botIds: [...new Set([botId, ...(superagent ? [superagent.id] : [])])],
      kinds: ['lookAround']
    })
  }

  /** What a restart left half done, once, before anything new. */
  start(): Promise<void> {
    this.started ??= this.recover().catch((error: unknown) => {
      this.started = null
      throw error
    })
    return this.started
  }

  private async recover(): Promise<void> {
    const store = this.runtime.goals
    closeAbandonedGoalRuns(this.runtime, Date.now())
    const { proposals } = await store.closeAbandoned()
    await this.prep.recover(proposals)
    for (const bot of this.bots()) {
      await store.adoptSuggestions(bot.id, openSuggestions(this.runtime.lookAround.get(bot.id)))
      await this.presenter.recover(bot)
    }
    await this.refreshTriggers()
  }

  /** The scheduler's minute. Runs that take longer go on by themselves. */
  async tick(): Promise<void> {
    if (this.ticking || isHostShuttingDown()) {
      return
    }
    this.ticking = true
    try {
      await this.start()
      const store = this.runtime.goals
      const now = Date.now()
      // Sampled each minute, so the awake clock sees every sleep.
      goalRunPower().settled()
      for (const bot of this.bots()) {
        await syncDefaultGoal(store, bot, this.runtime.lookAround.get(bot.id), now)
      }
      await this.probes.tick()
      for (const proposal of await store.expireProposals(now)) {
        await closeProposalItem(this.runtime, proposal, 'expired')
        this.changed(proposal.botId)
      }
      await this.briefings.recover()
      await this.prep.cleanUp()
      if (now - this.decayedAt >= DECAY_EVERY_MS) {
        this.decayedAt = now
        await store.decay(now)
      }
      const active = new Set(await store.activeBots())
      const unsent = new Set(await store.botsWithUnsentDigests())
      for (const bot of this.bots()) {
        if (active.has(bot.id) || unsent.has(bot.id)) {
          void this.work(bot, { active: active.has(bot.id), unsent: unsent.has(bot.id) }).catch(
            (error: unknown) => console.warn('[goals] a bot’s goals could not run', error)
          )
        }
      }
      void this.briefings.brief()
    } finally {
      this.ticking = false
    }
  }

  /** Judge, prepare, present, in that order, so a digest holds what was just found. A card its chat
   *  did not take before is tried first, for a bot whose goals are off by now too. */
  private async work(bot: Bot, has: { active: boolean; unsent: boolean }): Promise<void> {
    if (this.working.has(bot.id)) {
      return
    }
    this.working.add(bot.id)
    try {
      if (has.unsent && (await this.presenter.recover(bot))) {
        this.changed(bot.id)
      }
      if (!has.active) {
        return
      }
      const outcome = await this.triage.consider(bot)
      const superagent = this.briefings.superagentOf(bot)
      const urgent = await this.presenter.urgent(
        bot,
        superagent && !bot.goalUrgentDirect
          ? (proposal) => this.briefings.urgent(superagent, proposal)
          : undefined
      )
      const presented = superagent ? 0 : await this.presenter.digest(bot)
      const failed = !outcome.ran && outcome.reason === 'run_failed'
      if (outcome.ran || failed || urgent + presented > 0) {
        this.changed(bot.id)
      }
    } finally {
      this.working.delete(bot.id)
    }
    await this.briefings.brief()
    // What a briefing brought went out as it was; the rest is prepared for the next one.
    if (!isHostShuttingDown() && (await this.prep.next(bot))) {
      this.changed(bot.id)
    }
  }

  /** Suggests goals for the shelf, when the host has room for it. */
  async suggest(bot: Bot): Promise<GoalTriageOutcome> {
    await this.start()
    const outcome = await this.triage.suggest(bot)
    this.changed(bot.id)
    return outcome
  }

  /** Today's runs and how many are left, for a client to show. */
  runsToday(botId: string) {
    return this.runtime.goals.triageRunsSince(botId, goalBudgetDayStart(Date.now()))
  }

  // Connector events

  onTriggersChanged(listener: () => void): () => void {
    this.triggerListeners.add(listener)
    return () => this.triggerListeners.delete(listener)
  }

  /** Reads which events goals listen for; the connector asks for them synchronously. */
  async refreshTriggers(): Promise<void> {
    const before = JSON.stringify(this.triggers(0))
    this.active = await this.runtime.goals.activeProbes()
    if (JSON.stringify(this.triggers(0)) !== before) {
      this.triggerListeners.forEach((listener) => listener())
    }
  }

  triggers(taken: number): ConnectorTrigger[] {
    return this.runtime.bots.enabled()
      ? buildGoalTriggers(this.active, this.runtime.bots.list(), taken)
      : []
  }

  /** Takes an event the connector delivered for a goal; true when a goal here listens for it. */
  async deliver(delivery: TriggerDelivery): Promise<boolean> {
    if (!isGoalAutomationId(delivery.automationId)) {
      return false
    }
    await this.refreshTriggers()
    const findings = goalFindingsOfDelivery(this.active, delivery)
    if (!findings) {
      return false
    }
    if ((await this.runtime.goals.recordFindings(delivery.botId, findings)) > 0) {
      this.changed(delivery.botId)
    }
    return true
  }
}

const engines = new WeakMap<object, GoalEngine>()

export function runtimeGoals(runtime: KnotportRuntimeService): GoalEngine {
  const existing = engines.get(runtime)
  if (existing) {
    return existing
  }
  const engine = new GoalEngine(runtime)
  engines.set(runtime, engine)
  return engine
}

/** Rides the scheduler's minute beside looks and Dream; a failure here never reaches either. */
export function bindGoalsToAutomations(runtime: KnotportRuntimeService): void {
  void Promise.resolve()
    .then(() => runtimeGoals(runtime).tick())
    .catch((error: unknown) => console.warn('[goals] tick failed', error))
}
