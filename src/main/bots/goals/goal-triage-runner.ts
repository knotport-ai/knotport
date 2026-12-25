// One run per bot reads what its goals' probes found and says what is worth proposing. It
// starts only when there is enough to read and the host has room, and any agent can do it.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { goalTriageSessionPrefix } from '../../../shared/bots/bot-internal-session'
import { goalDigestDueAt } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_TIMES, type Goal, type GoalFinding } from '../../../shared/bots/bot-goals'
import type { GoalRunEnd } from './goal-run-session'
import type { GoalTriageRecord, GoalTriageTrigger } from './goal-runs'
import type { GoalStoreRemote } from './goal-store-ops'
import {
  admitGoalTriage,
  digestNeedsTriage,
  goalBudgetDayStart,
  goalTriageRetryAt,
  type GoalAdmissionReading,
  type GoalDeferral
} from './goal-triage-admission'
import {
  goalSuggestionPrompt,
  goalTriagePrompt,
  goalTriageRefs,
  type GoalSuggestionPack,
  type GoalTriageRefs
} from './goal-triage-prompt'
import { readGoalSuggestionReply, readGoalTriageReply } from './goal-triage-reply'

/** Findings are read once together they weigh this much, or just before a digest needs them. */
export const TRIAGE_WEIGHT = 3

export type GoalHostReading = Omit<
  GoalAdmissionReading,
  'runsToday' | 'coolingDown' | 'lastChance' | 'busy'
>

export type GoalTriageDeps = {
  store: () => GoalStoreRemote
  reading: (bot: Bot) => Promise<GoalHostReading>
  /** Another turn or background run of the bot is going. */
  busy: (bot: Bot) => boolean
  /** A digest slot came while the goal had nothing for it. */
  passedQuietly: (goalId: string, slotKey: string) => boolean
  run: (bot: Bot, run: { sessionId: string; title: string; text: string }) => Promise<GoalRunEnd>
  preferences: (bot: Bot) => Promise<{ goalId: string; text: string }[]>
  suggestionFacts: (
    bot: Bot
  ) => Promise<Pick<GoalSuggestionPack, 'repos' | 'connectors' | 'recent'>>
  now: () => number
}

export type GoalTriageOutcome =
  | { ran: true; proposals: number }
  | { ran: false; reason: GoalDeferral | 'nothing' | 'running' | 'run_failed' }

/** Whether what is waiting is worth a run: something may be urgent, enough piled up, or a digest is
 *  about to need it. */
export function triageAskOf(
  pending: readonly Pick<GoalFinding, 'weight' | 'urgentCandidate'>[],
  lastChance: boolean
): 'urgent' | 'delta' | null {
  if (pending.length === 0) {
    return null
  }
  if (pending.some((finding) => finding.urgentCandidate)) {
    return 'urgent'
  }
  const weight = pending.reduce((sum, finding) => sum + finding.weight, 0)
  return weight >= TRIAGE_WEIGHT || lastChance ? 'delta' : null
}

export class GoalTriageRunner {
  private readonly running = new Set<string>()

  constructor(private readonly deps: GoalTriageDeps) {}

  isRunning(botId: string): boolean {
    return this.running.has(botId)
  }

  /** One run over everything the bot's active goals have waiting, if it is worth one and may start. */
  async consider(bot: Bot): Promise<GoalTriageOutcome> {
    return this.alone(bot, async () => {
      const store = this.deps.store()
      const now = this.deps.now()
      const goals = (await store.goals(bot.id)).filter((goal) => goal.status === 'active')
      const pending = await store.pendingFindings(bot.id)
      if (goals.length === 0 || pending.length === 0) {
        return { ran: false, reason: 'nothing' }
      }
      const record = await store.triageRecord(bot.id)
      const found = await store.goalIdsOfFindings(pending.map(({ id }) => id))
      const waiting = new Set(Object.values(found).flat())
      const lastChance = await this.lastChance(
        bot,
        goals.filter(({ id }) => waiting.has(id)),
        record,
        now
      )
      let ask = triageAskOf(pending, lastChance)
      if (!ask) {
        return { ran: false, reason: 'nothing' }
      }
      const reading: GoalAdmissionReading = {
        ...(await this.deps.reading(bot)),
        busy: this.deps.busy(bot),
        coolingDown: now < (goalTriageRetryAt(record) ?? now),
        runsToday: await store.triageRunsSince(bot.id, goalBudgetDayStart(now)),
        lastChance
      }
      let admission = admitGoalTriage(ask, reading)
      if (!admission.admit && admission.toDigest) {
        // Today's urgent runs are spent: the news is read as any other, for the next digest.
        ask = triageAskOf(
          pending.map((finding) => ({ ...finding, urgentCandidate: false })),
          lastChance
        )
        admission = ask ? admitGoalTriage(ask, reading) : admission
      }
      return admission.admit && ask
        ? this.triage(bot, goals, pending, ask)
        : { ran: false, reason: admission.admit ? 'nothing' : admission.reason }
    })
  }

  private async alone(
    bot: Bot,
    work: () => Promise<GoalTriageOutcome>
  ): Promise<GoalTriageOutcome> {
    if (this.running.has(bot.id)) {
      return { ran: false, reason: 'running' }
    }
    this.running.add(bot.id)
    try {
      return await work()
    } finally {
      this.running.delete(bot.id)
    }
  }

  /** Whether a digest is about to need what these goals have waiting. */
  private async lastChance(
    bot: Bot,
    goals: readonly Goal[],
    { lastReadAt }: GoalTriageRecord,
    now: number
  ): Promise<boolean> {
    for (const goal of goals) {
      // A slot with nothing to say is never begun. Once it was read for, what trickles in after
      // waits until there is enough of it, so a quiet day costs no run each time.
      const due = goalDigestDueAt(goal.cadence, now)
      const readFor = due && lastReadAt !== null && lastReadAt >= Math.max(due.at, goal.createdAt)
      const begun = new Set<string>()
      const keys: string[] = []
      digestNeedsTriage(goal.cadence, now, (key) => keys.push(key) > 0)
      for (const key of keys) {
        const over = (readFor && key === due.key) || this.deps.passedQuietly(goal.id, key)
        if (over || (await this.deps.store().digestBegun(bot.id, key))) {
          begun.add(key)
        }
      }
      if (digestNeedsTriage(goal.cadence, now, (key) => begun.has(key))) {
        return true
      }
    }
    return false
  }

  private async triage(
    bot: Bot,
    goals: readonly Goal[],
    findings: readonly GoalFinding[],
    trigger: GoalTriageTrigger
  ): Promise<GoalTriageOutcome> {
    const store = this.deps.store()
    const startedAt = this.deps.now()
    const sessionId = goalTriageSessionPrefix + randomUUID()
    const recent = await store.listProposals(bot.id, {
      since: startedAt - GOAL_TIMES.notNow,
      limit: 200
    })
    const titlesOf = (...states: string[]): string[] =>
      recent.filter(({ state }) => states.includes(state)).map(({ title }) => title)
    const pack = {
      goals,
      findings,
      goalIdsOf: await store.goalIdsOfFindings(findings.map(({ id }) => id)),
      history: {
        open: titlesOf('candidate', 'queued', 'presented'),
        accepted: titlesOf('accepted', 'done'),
        declined: titlesOf('declined')
      },
      preferences: await this.deps.preferences(bot),
      now: startedAt
    }
    const refs = goalTriageRefs(pack)
    await store.beginTriage({
      sessionId,
      botId: bot.id,
      trigger,
      startedAt,
      findingsIn: findings.length
    })
    const end = await this.deps.run(bot, {
      sessionId,
      title: 'Goals',
      text: goalTriagePrompt(pack, refs)
    })
    if (!end.ok) {
      await store.endTriage(sessionId, this.deps.now(), end.error)
      // The findings stay waiting. Each failure in a row puts the next try off for longer.
      return { ran: false, reason: 'run_failed' }
    }
    const proposals = await this.keep(bot, sessionId, refs, findings, end.message)
    await store.markTriaged(
      findings.map(({ id }) => id),
      this.deps.now()
    )
    await store.endTriage(sessionId, this.deps.now())
    return { ran: true, proposals }
  }

  /** Stores what the reply said, each part through the same checks a command gets. */
  private async keep(
    bot: Bot,
    sessionId: string,
    refs: GoalTriageRefs,
    findings: readonly GoalFinding[],
    message: string
  ): Promise<number> {
    const store = this.deps.store()
    const reply = readGoalTriageReply(message)
    const idsOf = (names: readonly string[]): string[] =>
      names.flatMap((name) => refs.findings.get(name) ?? [])
    for (const group of reply.groups) {
      const ids = idsOf(group.findings)
      if (ids.length > 1) {
        const joined = findings.find(({ id, clusterId }) => ids.includes(id) && clusterId)
        await store.clusterFindings(
          bot.id,
          ids,
          joined?.clusterId
            ? { clusterId: joined.clusterId }
            : group.title
              ? { title: group.title }
              : {}
        )
      }
    }
    let kept = 0
    for (const { goal, action, target, auto, evidence, ...said } of reply.proposals) {
      const goalId = refs.goals.get(goal)
      if (!goalId) {
        continue
      }
      const outcome = await store.draftProposal(
        bot.id,
        {
          ...said,
          goalId,
          actionKind: action,
          ...(target ? { target } : {}),
          ...(auto ? { autoAction: auto } : {}),
          evidence: idsOf(evidence)
        },
        { sessionId },
        this.deps.now()
      )
      kept += outcome.ok && outcome.created ? 1 : 0
    }
    return kept
  }

  /** Why no run may fill the shelf now; null when one may. */
  async refusesSuggesting(bot: Bot): Promise<GoalDeferral | null> {
    const store = this.deps.store()
    const now = this.deps.now()
    const admission = admitGoalTriage('delta', {
      ...(await this.deps.reading(bot)),
      busy: this.deps.busy(bot),
      coolingDown: now < (goalTriageRetryAt(await store.triageRecord(bot.id)) ?? now),
      runsToday: await store.triageRunsSince(bot.id, goalBudgetDayStart(now)),
      lastChance: true
    })
    return admission.admit ? null : admission.reason
  }

  /** Fills the shelf of goals the owner could turn on. With no room to run a model it stays empty:
   *  nothing canned stands in for it. */
  async suggest(bot: Bot): Promise<GoalTriageOutcome> {
    return this.alone(bot, async () => {
      const refused = await this.refusesSuggesting(bot)
      if (refused) {
        return { ran: false, reason: refused }
      }
      const store = this.deps.store()
      const startedAt = this.deps.now()
      const sessionId = goalTriageSessionPrefix + randomUUID()
      const text = goalSuggestionPrompt({
        ...(await this.deps.suggestionFacts(bot)),
        goals: (await store.goals(bot.id)).map(({ title }) => title),
        dismissed: await store.dismissedSuggestionTitles(bot.id)
      })
      await store.beginTriage({
        sessionId,
        botId: bot.id,
        trigger: 'suggestions',
        startedAt,
        findingsIn: 0
      })
      const end = await this.deps.run(bot, { sessionId, title: 'Goal suggestions', text })
      await store.endTriage(sessionId, this.deps.now(), end.ok ? undefined : end.error)
      if (!end.ok) {
        return { ran: false, reason: 'run_failed' }
      }
      let kept = 0
      for (const { preview, ...goal } of readGoalSuggestionReply(end.message)) {
        const outcome = await store.suggestGoal(bot.id, {
          title: goal.title,
          intent: goal.intent,
          preview,
          draft: { kind: 'create', goal: { ...goal, autonomy: 'observe', allowedActions: [] } },
          origin: 'shelf'
        })
        kept += outcome.ok && outcome.created ? 1 : 0
      }
      return { ran: true, proposals: kept }
    })
  }
}
