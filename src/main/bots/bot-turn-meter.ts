// The Live Resource Meter a bot chat's turns carry, counted from this host's launch of its agent.
import {
  harnessProfileKnobs,
  type HarnessMeterCadence,
  type HarnessProfile
} from '../../shared/harness/harness-profile'
import { meterChangeBucket, renderMeterLine, type MeterInput } from '../../shared/harness/meter'
import type { BotTurnMeter } from './bot-turn-rules-update'

/** The meter's host readings; the turn context adds elapsed time and the turn count. */
export type BotMeterReadings = Omit<MeterInput, 'elapsedMs' | 'turn'>

export type BotTurnMeters = {
  /** The chat's agent (re)launched: elapsed time and the turn count start over. */
  launched: (sessionId: string) => void
  /** Counts a turn and renders its meter; null where the chat gets no meter (a confined chat). */
  next: (sessionId: string) => Promise<BotTurnMeter | null>
}

export type BotTurnMeterOptions = {
  /** Active harness profile; determines `meterCadence` when `cadence` is not passed directly. */
  harnessProfile?: HarnessProfile | null
  /** Explicit cadence override (`every-turn` or `milestones`). */
  cadence?: HarnessMeterCadence
}

export function createBotTurnMeters(
  readings: (sessionId: string) => Promise<BotMeterReadings | null>,
  clock: () => number,
  options?: BotTurnMeterOptions
): BotTurnMeters {
  const launches = new Map<string, { at: number; turns: number }>()
  const cadence: HarnessMeterCadence =
    options?.cadence ??
    (options?.harnessProfile
      ? harnessProfileKnobs(options.harnessProfile).meterCadence
      : 'milestones')
  return {
    launched: (sessionId) => {
      launches.set(sessionId, { at: clock(), turns: 0 })
    },
    next: async (sessionId) => {
      const launch = launches.get(sessionId) ?? { at: clock(), turns: 0 }
      launches.set(sessionId, { ...launch, turns: launch.turns + 1 })
      const read = await readings(sessionId).catch(() => null)
      if (!read) {
        return null
      }
      const input: MeterInput = { ...read, elapsedMs: clock() - launch.at, turn: launch.turns + 1 }
      return { line: renderMeterLine(input), bucket: meterChangeBucket(input, cadence) }
    }
  }
}
