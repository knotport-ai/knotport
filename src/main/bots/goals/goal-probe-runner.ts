// Runs the probes of every goal that is on: each no sooner than its source allows, backing off when
// it fails, one after another. No model runs here.
import type { GoalProbeInput } from '../../../shared/bots/bot-goal-probes'
import {
  GoalProbeTargetSchemas,
  type GoalProbeAdapterId
} from '../../../shared/bots/bot-goal-probes'
import { GOAL_REFUSALS, type GoalProbeStart } from './goal-store-types'
import type { GoalStoreRemote } from './goal-store-ops'
import type { GoalRefusal } from './goal-findings'
import { goalFindingOf, type OwnedGoalProbe } from './goal-connector-triggers'
import type { GoalProbeAdapter } from './probes/probe-adapter'

export type GoalProbeAdapters = Readonly<Record<GoalProbeAdapterId, GoalProbeAdapter>>

export const PROBE_TIMEOUT_MS = 30_000
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000
/** Polls one tick makes at most, so a long list spreads over several. */
const POLLS_PER_TICK = 25

export type GoalProbeRunnerDeps = {
  store: () => Pick<GoalStoreRemote, 'activeProbes' | 'recordPoll' | 'failPoll'>
  adapters: GoalProbeAdapters
  /** The bots whose goals run now: neither paused nor gone. */
  bots: () => ReadonlySet<string>
  /** New findings a bot now holds. */
  found: (botId: string) => void
  now: () => number
}

/** Doubles from the probe's own interval, up to six hours. */
export function probeBackoffMs(minIntervalMs: number, failures: number): number {
  return Math.min(MAX_BACKOFF_MS, Math.max(60_000, minIntervalMs) * 2 ** Math.min(failures, 10))
}

export function probeDue(
  probe: Pick<OwnedGoalProbe, 'polledAt' | 'backoffUntil'>,
  minIntervalMs: number | null,
  now: number
): boolean {
  return (
    minIntervalMs !== null &&
    (probe.backoffUntil === null || now >= probe.backoffUntil) &&
    // A clock set back must not hold a probe until it catches up.
    (now - probe.polledAt >= minIntervalMs || now < probe.polledAt)
  )
}

export class GoalProbeRunner {
  private ticking = false

  constructor(private readonly deps: GoalProbeRunnerDeps) {}

  async tick(): Promise<void> {
    if (this.ticking) {
      return
    }
    this.ticking = true
    try {
      const running = this.deps.bots()
      const due = (await this.deps.store().activeProbes())
        .filter(
          (probe) =>
            running.has(probe.botId) &&
            probeDue(probe, this.deps.adapters[probe.adapter].minIntervalMs, this.deps.now())
        )
        .slice(0, POLLS_PER_TICK)
      for (const probe of due) {
        await this.poll(probe)
      }
    } finally {
      this.ticking = false
    }
  }

  private async poll(probe: OwnedGoalProbe): Promise<void> {
    const adapter = this.deps.adapters[probe.adapter]
    const store = this.deps.store()
    try {
      const { facts, watermark } = await adapter.poll(probe.target, probe.watermark, {
        botId: probe.botId,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        now: this.deps.now()
      })
      const created = await store.recordPoll(
        probe.id,
        probe.botId,
        facts.map((fact) => goalFindingOf(probe, fact)),
        watermark,
        this.deps.now()
      )
      if (created > 0) {
        this.deps.found(probe.botId)
      }
    } catch (error) {
      // The source's own words can hold what it was asked for, so only the kind of probe is logged.
      console.warn(
        `[goals] a ${probe.adapter} probe failed`,
        error instanceof Error ? error.name : 'unknown error'
      )
      const now = this.deps.now()
      await store.failPoll(
        probe.id,
        now + probeBackoffMs(adapter.minIntervalMs ?? 0, probe.failures + 1),
        now
      )
    }
  }

  /** Each source's newest point, read when a goal is made. One that can't say stops the goal: it
   *  would otherwise start by reading back its whole history. */
  async start(
    botId: string,
    probes: readonly GoalProbeInput[]
  ): Promise<{ ok: true; probes: GoalProbeStart[] } | GoalRefusal> {
    const started: GoalProbeStart[] = []
    for (const probe of probes) {
      const target = GoalProbeTargetSchemas[probe.adapter].safeParse(probe.target)
      if (!target.success) {
        return {
          ok: false,
          refusal: `The ${probe.adapter} source is not set up right: ${target.error.issues[0]?.message ?? 'check it'}.`
        }
      }
      const watermark = await this.deps.adapters[probe.adapter]
        .head(target.data, {
          botId,
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          now: this.deps.now()
        })
        .catch(() => '')
      if (!watermark) {
        return { ok: false, refusal: `${GOAL_REFUSALS.watermark} (${probe.adapter})` }
      }
      started.push({ ...probe, target: target.data, watermark })
    }
    return { ok: true, probes: started }
  }
}
