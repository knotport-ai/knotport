// What this computer says before a goal's run may start, and where its bot can hear of things.
import type { Bot } from '../../../shared/bot-types'
import { ResourceTelemetryClient } from '../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { selectedSavedAccount } from '../../providers/accounts/selected-saved-account'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { classifyResourceTelemetry } from '../../runtime/orchestration/scheduler/concurrency-governor'
import { botTurns } from '../bot-automation-sessions'
import { usageLimitedUntil } from '../bot-look-around-failures'
import { dreamBotSessions } from '../memory/dream-sources'
import { goalRunPower } from './goal-run-session'
import type { GoalHostReading } from './goal-triage-deps'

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

  /** Where the bot can hear of things, besides the repositories its work is about. */
  connectors(bot: Bot): string[] {
    return [
      ...(bot.slack || bot.slackApps?.length ? ['slack'] : []),
      ...(bot.linear || bot.linearWorkspaces?.length ? ['linear'] : []),
      ...(bot.github ? ['github'] : [])
    ]
  }
}
