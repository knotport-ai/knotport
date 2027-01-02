// A bot's work record over RPC: `knotport bot work list`, `forget` when its owner starts fresh, and
// `knotport bot report-told` for the workers' reports its reply tells.
import type { BotWorkListResult } from '../../../../shared/bots/bot-work-list'
import type { Bot } from '../../../../shared/bot-types'
import {
  BotReportTold,
  BotWorkForget,
  BotWorkList
} from '../../../../shared/rpc-contract/bots-work-params'
import { runningTurnItemId } from '../../../bots/bot-running-turn'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { chatRootOf } from '../../../bots/bot-worker-report-read'
import {
  getOwnerWorkerReport,
  recordOwnerReportTellings
} from '../../orchestration/db/bot-requests/owner-worker-reports'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { verifiedCaller } from './bots-verified-caller'

/** A session id names a chat only on its own host, so a paired client's claim names none. */
function callerOf(callerSessionId: string | undefined, context: RpcContext): string | undefined {
  return context.pairedDeviceId === undefined ? callerSessionId : undefined
}

/** The named bot, else the one whose chat runs the command. A bot acts only on its own work; --bot
 *  is for its owner's own terminal. */
function botOf(params: { botId?: string; callerSessionId?: string }, context: RpcContext): Bot {
  const { runtime } = context
  const caller = callerOf(params.callerSessionId, context)
  const callerBot = caller ? botOfSession(runtime.bots, caller) : null
  if (callerBot && params.botId && params.botId !== callerBot.id) {
    throw new InvalidArgumentError('A bot can reach only its own work.')
  }
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : callerBot
  if (!bot) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  return bot
}

export const BOT_WORK_METHODS = [
  defineMethod({
    name: 'bots.work.list',
    permission: 'workspace',
    share: 'not-shared',
    params: BotWorkList,
    handler: async (params, context): Promise<BotWorkListResult> => {
      context.runtime.bots.assertEnabled()
      const bot = botOf(params, context)
      return { items: await context.runtime.botWork.list(bot.id), botName: bot.name }
    }
  }),
  defineMethod({
    name: 'bots.work.forget',
    permission: 'workspace',
    share: 'not-shared',
    params: BotWorkForget,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const caller = callerOf(params.callerSessionId, context)
      return { forgotten: caller ? await context.runtime.botWork.forget(caller) : false }
    }
  }),
  defineMethod({
    name: 'bots.work.reportTold',
    permission: 'workspace',
    share: 'not-shared',
    params: BotReportTold,
    handler: (params, context): { told: string[] } => {
      const { runtime } = context
      runtime.bots.assertEnabled()
      const { sessionId } = verifiedCaller(context, params.callerSessionId)
      if (!sessionId || !botOfSession(runtime.bots, sessionId)) {
        throw new InvalidArgumentError('Run this from the bot’s chat the reports came to.')
      }
      const db = runtime.getOrchestrationDb()
      const told = [...new Set(params.messageIds)]
      // Only the chat that started a worker speaks for its report: not another bot, nor its own other chats.
      const strange = told.filter((id) => {
        const report = getOwnerWorkerReport(db, id)
        return !report || chatRootOf(report.session_id) !== chatRootOf(sessionId)
      })
      if (strange.length > 0) {
        throw new InvalidArgumentError(
          `No worker's report to this chat has the message id ${strange.join(', ')}, so nothing was recorded. Each report's own mail names its id.`
        )
      }
      recordOwnerReportTellings(db, told, runningTurnItemId(sessionId))
      return { told }
    }
  })
]
