import { randomUUID } from 'node:crypto'
import { dreamSessionPrefix } from '../../../shared/bots/bot-internal-session'
import { BOT_FAILURE_COPY } from '../../../shared/bots/bot-failure-copy'
import {
  botTidyUp,
  tidyUpChangeCount,
  tidyUpNoteText,
  TIDY_UP_HOURS
} from '../../../shared/bot-memory/views'
import type { Bot } from '../../../shared/bot-types'
import { ResourceTelemetryClient } from '../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { classifyResourceTelemetry } from '../../runtime/orchestration/scheduler/concurrency-governor'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { botTurns } from '../bot-automation-sessions'
import { writeInChat } from '../bot-chat-status-line'
import { withBackgroundRun } from '../bot-background-run-history'
import { botHomeFolder } from '../bot-home'
import type { BotTidyUpState } from '../bot-look-around-state'
import { consolidateGoalFeedback } from '../goals/goal-feedback-memory'
import { CONSOLIDATION_IDLE_MS, runDreamConsolidation } from './consolidator'
import { readyForDream } from './dream-ready'
import { dreamBotSessions, gatherDreamSignals } from './dream-sources'
import { BotMemoryError } from './ledger-io'
import { assessDreamLessons } from './dream-assessment'

const DAY = 86_400_000
const INITIAL_LOOKBACK = 14 * DAY
const active = new WeakMap<KnotportRuntimeService, Set<string>>()
const ticking = new WeakSet<KnotportRuntimeService>()
const telemetry = new WeakMap<KnotportRuntimeService, ResourceTelemetryClient>()

export const dreamRunning = (runtime: KnotportRuntimeService, botId: string) =>
  active.get(runtime)?.has(botId) === true

/** The last overnight slot the setting was on for. A sleeping host catches up when it wakes. */
export function dreamDue(
  bot: Pick<Bot, 'createdAt' | 'tidyUp' | 'paused'>,
  state: BotTidyUpState,
  now: number
) {
  const setting = botTidyUp(bot)
  if (!setting.on || bot.paused) {
    return false
  }
  const slot = new Date(now)
  slot.setHours(TIDY_UP_HOURS.from, 0, 0, 0)
  if (slot.getTime() > now) {
    slot.setDate(slot.getDate() - 1)
  }
  const since = setting.since ?? bot.createdAt
  const last = state.lastScheduledAt ?? state.checkedAt ?? state.runs.at(-1)?.startedAt ?? 0
  const oldest = new Date(slot)
  oldest.setDate(oldest.getDate() - (setting.every === 'week' ? 6 : 0))
  return now >= since && slot.getTime() >= since && last < oldest.getTime()
}

export async function runBotDream(
  runtime: KnotportRuntimeService,
  bot: Bot,
  trigger: 'manual' | 'night',
  useAgent = true
) {
  const running = active.get(runtime) ?? new Set<string>()
  if (running.has(bot.id)) {
    throw new BotMemoryError('tidy_now_running', 'tidy_now_running')
  }
  if (bot.paused || isHostShuttingDown()) {
    throw new BotMemoryError('tidy_now_paused', 'tidy_now_paused')
  }
  if (
    runtime.unsettledBotSessions.has(bot.id, botTurns.running) ||
    dreamBotSessions(bot).some(({ sessionId }) => botTurns.running(sessionId))
  ) {
    throw new BotMemoryError('tidy_now_busy', 'tidy_now_busy')
  }
  const startedAt = Date.now()
  const through = startedAt - 1
  const sessionId = dreamSessionPrefix + randomUUID()
  running.add(bot.id)
  active.set(runtime, running)
  const update = (change: (state: BotTidyUpState) => BotTidyUpState) =>
    runtime.lookAround.update(bot.id, (state) => ({
      state: { ...state, tidyUp: change(state.tidyUp ?? { runs: [] }) },
      result: undefined
    }))
  const finish = (state: BotTidyUpState, error?: string) =>
    state.runs.map((run) =>
      run.sessionId === sessionId ? { ...run, endedAt: Date.now(), ...(error && { error }) } : run
    )
  try {
    update((state) => withBackgroundRun(state, sessionId, startedAt, 50))
    const prior = runtime.lookAround.get(bot.id).tidyUp
    const folder = botHomeFolder(bot)
    const firstFrom = Math.max(bot.createdAt - 1, prior?.through ?? startedAt - INITIAL_LOOKBACK)
    const options = {
      botId: bot.id,
      folder,
      store: runtime.bots.memory,
      firstFrom,
      through,
      trigger,
      mayCommit: () =>
        runtime.bots.enabled() &&
        !isHostShuttingDown() &&
        runtime.bots
          .list()
          .some((b) => b.id === bot.id && !b.paused && (trigger === 'manual' || botTidyUp(b).on)),
      gather: (window: { since: number; through: number }) =>
        gatherDreamSignals(runtime, bot, window)
    }
    await readyForDream(options)
    // What the owner's answers to proposals taught joins the memory this Dream then reads. Goals that
    // can't be read never hold it up.
    await consolidateGoalFeedback(runtime, bot).catch((error: unknown) =>
      console.warn('[goals] feedback could not be written to memory', error)
    )
    const result = await runDreamConsolidation({
      ...options,
      ...(useAgent && {
        assess: (candidates, memory) =>
          assessDreamLessons(runtime, bot, sessionId, candidates, memory)
      })
    }).catch((error: unknown) => {
      if (error instanceof BotMemoryError && error.code === 'dream_stale_memory') {
        return runDreamConsolidation(options)
      }
      throw error
    })
    update((state) => ({
      ...state,
      runs: finish(
        state,
        useAgent && result.unread ? BOT_FAILURE_COPY.tidyUpUnfinished : undefined
      ),
      ...(trigger === 'night' && { lastScheduledAt: startedAt }),
      ...(result.committed || !state.last ? { last: result.summary } : {})
    }))
    if (result.committed) {
      const tidyUp = { botId: bot.id, changes: tidyUpChangeCount(result.summary) }
      const note = { kind: 'status' as const, text: tidyUpNoteText(tidyUp), tidyUp }
      writeInChat(bot.chatSessionId ?? undefined, note, 'tidy-up')
    }
    return result
  } catch (error) {
    update((state) => ({
      ...state,
      runs: finish(state, BOT_FAILURE_COPY.tidyUpUnfinished),
      ...(trigger === 'night' && { lastScheduledAt: startedAt })
    }))
    throw error
  } finally {
    running.delete(bot.id)
    runtime.notifyBotsChanged({ botIds: [bot.id], kinds: ['lookAround'] })
  }
}

export async function tickBotDream(runtime: KnotportRuntimeService) {
  if (isHostShuttingDown() || ticking.has(runtime) || !runtime.bots.enabled()) {
    return
  }
  const now = Date.now()
  const bot = runtime.bots
    .list()
    .find(
      (b) =>
        !dreamRunning(runtime, b.id) &&
        dreamDue(b, runtime.lookAround.get(b.id).tidyUp ?? { runs: [] }, now) &&
        dreamBotSessions(b).every(
          (r) =>
            now - (r.lastTurn?.at ?? r.updatedAt) >= CONSOLIDATION_IDLE_MS &&
            !botTurns.running(r.sessionId)
        )
    )
  if (!bot) {
    return
  }
  ticking.add(runtime)
  try {
    const profile = getCanonicalUserDataPath()
    const client = telemetry.get(runtime) ?? new ResourceTelemetryClient(profile, profile)
    telemetry.set(runtime, client)
    const sample = await client.snapshot()
    const pressure = classifyResourceTelemetry(sample, Date.now())
    const { ramTotalMiB, ramUsedMiB } = sample.host
    const fallbackRoom =
      sample.source === 'fallback' &&
      !sample.stale &&
      ramTotalMiB !== null &&
      ramUsedMiB !== null &&
      ramTotalMiB - ramUsedMiB >= 2048
    if (pressure.state === 'headroom' || pressure.batteryOnly || fallbackRoom) {
      const current = runtime.bots.list().find(({ id }) => id === bot.id)
      if (
        current &&
        dreamDue(current, runtime.lookAround.get(bot.id).tidyUp ?? { runs: [] }, Date.now())
      ) {
        await runBotDream(runtime, current, 'night', pressure.state === 'headroom')
      }
    }
  } finally {
    ticking.delete(runtime)
  }
}
