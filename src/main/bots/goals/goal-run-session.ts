// One background run of a goal: recorded before it starts, held to a time limit awake, and stopped
// at it. Triage and prep share it, on whichever agent the bot runs.
import { randomUUID } from 'node:crypto'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { botTurns, runtimeBotAutomationSessions } from '../bot-automation-sessions'
import {
  awaitRunEnd,
  runGate,
  startWithinLimit,
  stopIfKept,
  watchBackgroundRun,
  type BackgroundRunPower,
  type RunStart
} from '../bot-background-run'
import { withBackgroundRun, type LookAroundRun } from '../bot-background-run-history'
import { systemBackgroundRunPower } from '../bot-background-run-power'
import { botMessageBody } from '../bot-run-message-body'
import type { BotRunSend } from '../bot-run-turn-watch'
import { watchBotTurnEnds } from '../bot-run-turn-watch'
import { runUsageLimitOf } from '../bot-run-usage-limit'
import { requireStructuredHost } from '../bot-structured-host'
import { startBotSession } from '../start-bot-session'

const RUNS_KEPT = 50

export type GoalRunGates = {
  beforeFirstMessage: () => Promise<void>
  beforeDelivery: () => boolean
}

export type GoalRunEnd =
  | { ok: true; message: string }
  /** `deferred`: it never reached the agent, so what it was for is still owed. */
  | { ok: false; error: GoalRunFailure; deferred?: true }

export type GoalRunFailure = 'timed_out' | 'usage_limit' | 'asleep' | 'failed' | 'could_not_start'

export type GoalRunRequest = {
  sessionId: string
  limitMs: number
  start: (gates: GoalRunGates) => Promise<BotRunSend>
}

let sharedPower: BackgroundRunPower | null = null
/** One reading of the host's power for every goal run, made on first use. */
export const goalRunPower = (): BackgroundRunPower => (sharedPower ??= systemBackgroundRunPower())

function changeRuns(
  runtime: KnotportRuntimeService,
  botId: string,
  change: (runs: LookAroundRun[]) => LookAroundRun[]
): void {
  runtime.lookAround.update(botId, (state) => ({
    state: state.goalRuns
      ? { ...state, goalRuns: { ...state.goalRuns, runs: change(state.goalRuns.runs) } }
      : state,
    result: null
  }))
}

/** Runs an earlier process left open: they can no longer end by themselves. */
export function closeAbandonedGoalRuns(runtime: KnotportRuntimeService, now: number): void {
  for (const bot of runtime.bots.list()) {
    const open = runtime.lookAround
      .get(bot.id)
      .goalRuns?.runs.some((run) => run.endedAt === undefined)
    if (open) {
      changeRuns(runtime, bot.id, (runs) =>
        runs.map((run) =>
          run.endedAt === undefined ? { ...run, endedAt: now, error: 'interrupted' } : run
        )
      )
    }
  }
}

/** A run that only reads and answers, in a conversation of its own. */
export function runGoalReading(
  runtime: KnotportRuntimeService,
  bot: Bot,
  run: { sessionId: string; title: string; text: string },
  limitMs: number
): Promise<GoalRunEnd> {
  return runGoalSession(runtime, bot, {
    sessionId: run.sessionId,
    limitMs,
    start: (gates) =>
      runtimeBotAutomationSessions(runtime, {
        refuseDuringShutdown: true,
        explicitAgent: true
      }).startConversation(bot, {
        ...run,
        actsFor: { actsFor: [...OWNER_ACTS_FOR] },
        ...gates
      })
  })
}

/** A run that prepares a draft, in the worktree made for it. */
export function runGoalPrep(
  runtime: KnotportRuntimeService,
  bot: Bot,
  run: { sessionId: string; title: string; text: string; worktree?: { id: string } },
  limitMs: number
): Promise<GoalRunEnd> {
  return runGoalSession(runtime, bot, {
    sessionId: run.sessionId,
    limitMs,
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
  })
}

async function runGoalSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  request: GoalRunRequest
): Promise<GoalRunEnd> {
  const { sessionId } = request
  // Recorded first, so its launch, tool calls and commands already know what it may do.
  runtime.lookAround.update(bot.id, (state) => ({
    state: {
      ...state,
      goalRuns: withBackgroundRun(state.goalRuns ?? { runs: [] }, sessionId, Date.now(), RUNS_KEPT)
    },
    result: null
  }))
  const power = goalRunPower()
  const watch = watchBackgroundRun(power, sessionId)
  const host = { stopTurn: botTurns.stop, turnRunning: botTurns.running }
  const gate = runGate(power, {
    scheduled: true,
    mayStart: () =>
      !isHostShuttingDown() &&
      runtime.bots.list().some((current) => current.id === bot.id && !current.paused)
  })
  let start: RunStart | undefined
  let end: GoalRunEnd = { ok: false, error: 'failed' }
  let usageLimited: LookAroundRun['usageLimited']
  try {
    start = startWithinLimit(
      watch,
      {
        setup: async () => watchBotTurnEnds(await requireStructuredHost(runtime)),
        start: async () => {
          const send = await request.start(gate)
          gate.afterStart()
          return send
        },
        stopTurn: () => botTurns.stop(sessionId)
      },
      request.limitMs
    )
    gate.attach(start)
    const ended = await awaitRunEnd(watch, host, sessionId, start)
    if (ended === 'timed_out') {
      end = { ok: false, error: 'timed_out' }
    } else if ('outcome' in ended && ended.outcome === 'success') {
      end = { ok: true, message: ended.message }
    } else {
      usageLimited = (await runUsageLimitOf(runtime, sessionId).catch(() => null)) ?? undefined
      end = { ok: false, error: usageLimited ? 'usage_limit' : 'failed' }
    }
  } catch (error) {
    if (!gate.deferred()) {
      console.warn('[goals] a run could not start', error)
    }
    end = { ok: false, error: 'could_not_start', ...(gate.kept() ? {} : { deferred: true }) }
    await stopIfKept(gate, host, sessionId, start)
  } finally {
    gate.finish()
    start?.dispose()
    const asleep = !end.ok && watch.slept()
    watch.end()
    if (asleep) {
      end = { ok: false, error: 'asleep', deferred: true }
    }
    const failure = end.ok ? {} : { error: end.error }
    changeRuns(runtime, bot.id, (runs) =>
      runs.map((run) =>
        run.sessionId === sessionId
          ? {
              ...run,
              endedAt: Date.now(),
              ...failure,
              ...(asleep ? { asleep: true as const } : {}),
              ...(usageLimited ? { usageLimited } : {})
            }
          : run
      )
    )
    runtime.unsettledBotSessions.finish(
      bot.id,
      sessionId,
      botTurns.running,
      runtimeBotAutomationSessions(runtime).release
    )
  }
  return end
}
