import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import type { BotAutomationSessions } from '../automations/bot-automation-launch'
import {
  awaitRunEnd,
  runGate,
  startWithinLimit,
  stopIfKept,
  watchBackgroundRun,
  type BackgroundRunPower,
  type BackgroundRunStop
} from './bot-background-run'
import type { BotTurnWatch } from './bot-run-turn-watch'
import { quadrantSessionPrefix } from './quadrant-session'
import type { UnsettledBotSessions } from './bot-unsettled-sessions'

type ScanHost = {
  sessions: Pick<BotAutomationSessions, 'startConversation' | 'release'>
  watchTurns: () => Promise<BotTurnWatch>
  stopTurn: BackgroundRunStop
  turnRunning: (id: string) => boolean
  power: BackgroundRunPower
  unsettled: UnsettledBotSessions
  mayStart: () => boolean
  quotaAvailable: () => Promise<boolean>
}

// The only write channel is the answer attributed to this run's exact, unedited opening message.
export async function runQuadrantTurn(host: ScanHost, bot: Bot, text: string, signal: AbortSignal) {
  const sessionId = quadrantSessionPrefix + randomUUID()
  let quotaDeferred = false
  const mayStart = () => !quotaDeferred && !signal.aborted && host.mayStart()
  if (
    !mayStart() ||
    host.unsettled.has(bot.id, host.turnRunning) ||
    !(await host.power.checkFullWake())
  ) {
    throw new Error('Background work suspended')
  }
  signal.throwIfAborted()
  const gate = runGate(host.power, { scheduled: true, mayStart })
  const watch = watchBackgroundRun(host.power, sessionId)
  const start = startWithinLimit(
    watch,
    {
      setup: host.watchTurns,
      start: async () => {
        await gate.beforeFirstMessage()
        const send = await host.sessions.startConversation(bot, {
          sessionId,
          text,
          title: 'Tasks Quadrant',
          actsFor: { actsFor: [...OWNER_ACTS_FOR] },
          beforeFirstMessage: async () => {
            // The admission gate must withdraw the opening before it enters the journal.
            quotaDeferred = !(await host.quotaAvailable())
            await gate.beforeFirstMessage()
          },
          beforeDelivery: gate.beforeDelivery
        })
        gate.afterStart()
        return send
      },
      stopTurn: () => host.stopTurn(sessionId)
    },
    3 * 60000
  )
  gate.attach(start)
  const abort = () => {
    gate.finish()
    start.dispose()
    if (gate.kept()) {
      void host.stopTurn(sessionId).catch(() => undefined)
    }
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    const ended = await awaitRunEnd(watch, host, sessionId, start)
    signal.throwIfAborted()
    if (ended === 'timed_out' || !('outcome' in ended) || ended.outcome !== 'success') {
      throw new Error('Background turn did not complete')
    }
    return { raw: ended.message }
  } catch (error) {
    if (!signal.aborted) {
      await stopIfKept(gate, host, sessionId, start)
    }
    if (quotaDeferred && !signal.aborted) {
      return { deferred: 'quota' as const }
    }
    throw error
  } finally {
    signal.removeEventListener('abort', abort)
    gate.finish()
    start.dispose()
    watch.end()
    host.unsettled.finish(bot.id, sessionId, host.turnRunning, host.sessions.release)
  }
}
