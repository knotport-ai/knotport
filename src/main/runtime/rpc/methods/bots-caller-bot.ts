import type { Bot } from '../../../../shared/bot-types'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { InvalidArgumentError } from '../core'
import { assertLookReadsOwn } from './bots-look-reads'
import { verifiedCaller, type VerifiedCallerContext } from './bots-verified-caller'

/** The bot `botId` names, else the calling chat's; a session id names a chat only on its own host,
 *  so a paired client's claim names none. A look may not name another bot than its own. */
export function namedOrCallerBot(
  params: { botId?: string; callerSessionId?: string },
  context: VerifiedCallerContext
): { bot: Bot; caller: string | undefined; callerBot: Bot | null } {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const caller = verifiedCaller(context, params.callerSessionId).sessionId
  const callerBot = caller ? botOfSession(runtime.bots, caller) : null
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : callerBot
  if (!bot) {
    throw new InvalidArgumentError(
      params.botId ? 'bot_not_found' : 'Name the bot with --bot, or run this from the bot’s chat.'
    )
  }
  assertLookReadsOwn(context, params.callerSessionId, bot.id)
  return { bot, caller, callerBot }
}
