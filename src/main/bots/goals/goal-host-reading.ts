// What this computer says before a goal's run may start, and what a run may know of the bot's work.
import type { Bot } from '../../../shared/bot-types'
import { ResourceTelemetryClient } from '../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { selectedSavedAccount } from '../../providers/accounts/selected-saved-account'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { classifyResourceTelemetry } from '../../runtime/orchestration/scheduler/concurrency-governor'
import { botTurns } from '../bot-automation-sessions'
import { usageLimitedUntil } from '../bot-look-around-failures'
import { dreamBotSessions, gatherDreamSignals } from '../memory/dream-sources'
import { githubNameOf } from './goal-host-prep'
import { goalRunPower } from './goal-run-session'
import type { GoalHostReading } from './goal-triage-runner'

const RECENT_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000
const ENOUGH_FREE_MIB = 2048

export class GoalHost {
  private telemetry: ResourceTelemetryClient | null = null

  constructor(private readonly runtime: KnotportRuntimeService) {}

  /** A turn or background run of the bot is going, so a goal's run waits. */
  busy(bot: Bot): boolean {
    const { lookAround, unsettledBotSessions } = this.runtime
    const state = lookAround.get(bot.id)
    return (
      unsettledBotSessions.has(bot.id, botTurns.running) ||
      [state.runs, state.tidyUp?.runs ?? [], state.goalRuns?.runs ?? []].some((runs) =>
        runs.some((run) => run.endedAt === undefined)
      ) ||
      dreamBotSessions(bot).some(({ sessionId }) => botTurns.running(sessionId))
    )
  }

  /** The host's own readings, for any agent the bot runs. */
  async reading(bot: Bot): Promise<GoalHostReading> {
    const { lookAround } = this.runtime
    const fullWake = goalRunPower().settled() && (await goalRunPower().checkFullWake())
    const profile = getCanonicalUserDataPath()
    this.telemetry ??= new ResourceTelemetryClient(profile, profile)
    const sample = await this.telemetry.snapshot()
    const { state, batteryOnly } = classifyResourceTelemetry(sample, Date.now())
    const { ramTotalMiB, ramUsedMiB } = sample.host
    // A host with only the basic reading still says how much memory is free.
    const roomByMemory =
      sample.source === 'fallback' &&
      !sample.stale &&
      ramTotalMiB !== null &&
      ramUsedMiB !== null &&
      ramTotalMiB - ramUsedMiB >= ENOUGH_FREE_MIB
    const account = selectedSavedAccount(
      bot.agent,
      this.runtime.requireStore().getSettings().antigravityChatAuth
    )
    const { runs, goalRuns } = lookAround.get(bot.id)
    return {
      fullWake,
      pressure: state === 'unknown' && roomByMemory ? 'steady' : state,
      batteryOnly: batteryOnly === true,
      usageLimited: [runs, goalRuns?.runs ?? []].some(
        (kept) => usageLimitedUntil(kept, account) > Date.now()
      )
    }
  }

  /** What a run that suggests goals may know: projects, connectors and recent work. */
  async suggestionFacts(bot: Bot) {
    const now = Date.now()
    const { signals } = await gatherDreamSignals(this.runtime, bot, {
      since: now - RECENT_LOOKBACK_MS,
      through: now
    }).catch(() => ({ signals: [] }))
    return {
      repos: this.runtime
        .listRepos()
        .flatMap((repo) => githubNameOf(repo) ?? [])
        .slice(0, 30),
      connectors: [
        ...(bot.slack || bot.slackApps?.length ? ['slack'] : []),
        ...(bot.linear || bot.linearWorkspaces?.length ? ['linear'] : []),
        ...(bot.github ? ['github'] : [])
      ],
      recent: signals.slice(-20).map(({ text }) => text)
    }
  }
}
