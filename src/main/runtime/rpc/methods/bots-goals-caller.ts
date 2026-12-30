// Who may read and change a bot's goals: its owner in Knotport or on their phone, and the bot itself
// from its owner's chats. What it watches is the owner's, so a chat with other people sees none of it.
import type { Bot } from '../../../../shared/bot-types'
import { goalBriefingSessionPrefix } from '../../../../shared/bots/bot-internal-session'
import { botItemPeopleOfChat } from '../../../bots/bot-item-access'
import { isPeopleBotSession } from '../../../bots/bot-group-runtime'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { ownerOrOwnPhoneOnly } from './bots-caller-gates'
import { itemsAccess } from './bots-items-caller'

const OWNERS_CHATS_ONLY = 'Goals are your owner’s. Use them from a chat with your owner only.'
const BOT_CHAT_ONLY = "Run this from the bot's chat."
const RUN_ONLY_READS = 'This run only reads and suggests. Leave this change to your owner.'

export type GoalCaller = {
  bot: Bot
  sessionId: string
  /** One of the bot's own read-only runs, not a chat. */
  run: boolean
}

function refusePeopleChats(context: RpcContext, sessionId: string | undefined): void {
  const { runtime } = context
  if (
    itemsAccess(context).kind !== 'everyone' ||
    (sessionId !== undefined &&
      (isPeopleBotSession(runtime, sessionId) ||
        botItemPeopleOfChat(runtime, runtime.botItems.chatRootOf(sessionId)) !== null))
  ) {
    throw new InvalidArgumentError(OWNERS_CHATS_ONLY)
  }
}

/** The bot a chat or run on this host belongs to; a paired client's claim names none. */
export function goalCaller(
  callerSessionId: string | undefined,
  context: RpcContext
): GoalCaller | null {
  const { runtime, pairedDeviceId } = context
  const sessionId = pairedDeviceId === undefined ? callerSessionId : undefined
  refusePeopleChats(context, sessionId)
  const bot = botOfCaller(runtime, sessionId, pairedDeviceId)
  return bot && sessionId
    ? { bot, sessionId, run: runtime.lookAround.botOfLook(sessionId) !== null }
    : null
}

/** A bot writing for itself. `chatOnly`: its read-only runs may not. */
export function goalWriter(
  callerSessionId: string,
  context: RpcContext,
  chatOnly = false
): GoalCaller {
  context.runtime.bots.assertEnabled()
  const caller = goalCaller(callerSessionId, context)
  if (!caller) {
    throw new InvalidArgumentError(BOT_CHAT_ONLY)
  }
  // A run arranging a briefing reads what other bots proposed; writing here would propose it again.
  if (caller.run && (chatOnly || caller.sessionId.startsWith(goalBriefingSessionPrefix))) {
    throw new InvalidArgumentError(RUN_ONLY_READS)
  }
  return caller
}

export function goalBot(context: RpcContext, botId: string): Bot {
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** The bot a read is about: a bot reads its own goals, its owner any bot's. */
export function goalReader(
  params: { botId?: string; callerSessionId?: string },
  context: RpcContext
): Bot {
  context.runtime.bots.assertEnabled()
  const caller = goalCaller(params.callerSessionId, context)
  if (caller) {
    if (params.botId && params.botId !== caller.bot.id) {
      throw new InvalidArgumentError('A bot reads only its own goals.')
    }
    return caller.bot
  }
  if (!params.botId) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  return goalBot(context, params.botId)
}

/** An answer or change only the owner makes, in Knotport or on their own phone. */
export function goalOwner(
  context: RpcContext,
  botId: string
): { bot: Bot; device: 'desktop' | 'phone' } {
  ownerOrOwnPhoneOnly(context, 'Only your owner does this, in Knotport.')
  context.runtime.bots.assertEnabled()
  return {
    bot: goalBot(context, botId),
    device: context.pairedDeviceId === undefined ? 'desktop' : 'phone'
  }
}

/** The owner changing a goal directly, or a bot asking to. */
export function goalChanger(
  params: { botId?: string; callerSessionId?: string },
  context: RpcContext
): { by: 'owner'; bot: Bot } | ({ by: 'bot' } & GoalCaller) {
  if (isAgentRpcCaller(context.caller)) {
    return { by: 'bot', ...goalWriter(params.callerSessionId ?? '', context, true) }
  }
  if (!params.botId) {
    throw new InvalidArgumentError('Missing bot id')
  }
  return { by: 'owner', bot: goalOwner(context, params.botId).bot }
}
