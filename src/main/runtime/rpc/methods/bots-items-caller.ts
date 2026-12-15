// Who is calling `bots.items.*`: only a bot's own chat on this host writes, and the author is always
// that bot. Look around and Tidy-up runs resolve to their bot too, so they may read but never write.
import type { Bot } from '../../../../shared/bot-types'
import { isKnotportSessionId } from '../../../../shared/agent-session/identity/knotport-session-address'
import { isBotBackgroundRun } from '../../../bots/bot-background-run-records'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { BotItemError } from '../../../bots/bot-item-error'
import { isPeopleBotSession } from '../../../bots/bot-group-runtime'
import {
  getActivePeopleOwnerTurn,
  type ActivePeopleOwnerTurn
} from '../../../bots/shared-groups/people-owner-turn-context'
import { isSessionTainted } from '../../../security/taint-policy'
import type { BotItemBotActor } from '../../../bots/bot-items-input'
import type { BotItemSource } from '../../../bots/bot-items-schema'
import { createCanonicalKnotportSessionResolver } from '../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { InvalidArgumentError, type RpcContext } from '../core'
import { isBotOwnChat } from '../../../bots/bot-own-chat'
import {
  botItemAccessOfCaller,
  botItemPeopleOfChat,
  type BotItemAccess
} from '../../../bots/bot-item-access'
import { botShareScopeOf } from '../../../bots/team-share/bot-share-chats'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'

export type BotItemWriter = {
  bot: Bot
  actor: BotItemBotActor
  /** The calling session itself (a /clear moves it on; the chat id is its lineage's root). */
  sessionId: string
  source: BotItemSource
  /** Whom an item this chat adds acts for: its teammates' accounts, or null for the owner. */
  actsForAccounts: readonly string[] | null
  /** Set when a verified owner `@mention` in a People 1:1 DM or unified group creates a task in Home Chat. */
  peopleOrigin?: ActivePeopleOwnerTurn
}

type CallerRuntime = Pick<
  KnotportRuntimeService,
  | 'bots'
  | 'lookAround'
  | 'botItems'
  | 'getOrchestrationDb'
  | 'listAutomationRuns'
  | 'showAutomation'
>

/** The items a call may reach, by the caller the host verified (a chat's or worker's session, a
 *  paired Knotport), else the terminal its call names; never a claimed session id. */
export function itemsAccess(
  context: Pick<RpcContext, 'runtime' | 'orchestrationCaller'> &
    Partial<Pick<RpcContext, 'callerScope' | 'orchestrationCompatibilityEvidence'>>
): BotItemAccess {
  const session = sessionCallerOf(context.orchestrationCaller)
  const terminal = context.orchestrationCompatibilityEvidence
  return botItemAccessOfCaller(context.runtime, {
    share: botShareScopeOf(context),
    peer: context.orchestrationCaller?.kind === 'peer',
    identity: session
      ? { handle: session.address, paneKey: session.paneKey, sessionId: session.sessionId }
      : terminal?.terminalHandle || terminal?.paneKey
        ? { handle: terminal.terminalHandle ?? '', paneKey: terminal.paneKey ?? null }
        : null
  })
}

const ONLY_BOT_CHATS =
  "Only a bot writes items, from one of its own chats. Run this from the bot's chat; your owner changes items in Knotport."
const PEOPLE_OWNER_ONLY =
  "Only the bot's verified owner can create a task from a People chat or group via a direct @mention. Ask the owner to @mention the bot directly or open its Home Chat."
const BACKGROUND_READ_ONLY =
  'Look around and Tidy-up runs read items but never change them. Suggest the change instead.'

/** The session a caller claims, honored only from this host's own CLI. */
function claimedSession(
  callerSessionId: string | undefined,
  context: Pick<RpcContext, 'pairedDeviceId'>
) {
  return context.pairedDeviceId === undefined ? callerSessionId : undefined
}

/** The bot whose items a read is for: `--bot` names one, else the calling chat's or run's bot. */
export function itemsReader(
  params: { botId?: string; callerSessionId?: string },
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'>
): Bot {
  const { runtime } = context
  if (params.botId) {
    const named = runtime.bots.list().find((bot) => bot.id === params.botId)
    if (!named) {
      throw new InvalidArgumentError('bot_not_found')
    }
    return named
  }
  const bot = botOfCaller(runtime, params.callerSessionId, context.pairedDeviceId)
  if (!bot) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  return bot
}

/** The writing bot and chat; refused for anything but a bot's own chat on this host. */
export function itemsWriter(
  callerSessionId: string | undefined,
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'>
): BotItemWriter {
  const runtime: CallerRuntime = context.runtime
  const sessionId = claimedSession(callerSessionId, context)
  if (!sessionId || !runtime.bots.enabled()) {
    throw new BotItemError('invalid_argument', ONLY_BOT_CHATS)
  }
  const isPeopleSession = isPeopleBotSession(context.runtime, sessionId)
  const peopleOrigin = isPeopleSession ? getActivePeopleOwnerTurn(sessionId) : null
  if (isPeopleSession) {
    const confined =
      sessionId.includes('-confined-') ||
      Boolean(context.runtime.getSessionConfinementPolicy?.(sessionId)?.confined) ||
      isSessionTainted(sessionId)
    if (confined || !peopleOrigin) {
      throw new BotItemError('invalid_argument', PEOPLE_OWNER_ONLY)
    }
  }
  const store = readAgentSessionRecordStore()
  const record = store?.getRecord(sessionId) ?? null
  const background =
    runtime.lookAround.botOfLook(sessionId) !== null ||
    runtime.lookAround.botOfTidyUp(sessionId) !== null ||
    (record !== null && isBotBackgroundRun(runtime.lookAround, record))
  if (background) {
    throw new BotItemError('invalid_argument', BACKGROUND_READ_ONLY)
  }
  const bot = botOfSession(runtime.bots, sessionId)
  if (!bot || !store || !record || !isKnotportSessionId(sessionId)) {
    throw new BotItemError('invalid_argument', ONLY_BOT_CHATS)
  }
  if (peopleOrigin && (bot.id !== peopleOrigin.botId || bot.remoteBot || bot.shareViewer)) {
    throw new BotItemError('invalid_argument', PEOPLE_OWNER_ONLY)
  }
  const rootOf = createCanonicalKnotportSessionResolver(store)
  const root = (id: string) => (isKnotportSessionId(id) ? rootOf(id) : id)
  if (!isBotOwnChat(record, runtime.getOrchestrationDb(), store)) {
    throw new BotItemError('invalid_argument', ONLY_BOT_CHATS)
  }
  const chatId = root(sessionId)
  return {
    bot,
    actor: { kind: 'bot', botId: bot.id, chatId },
    sessionId,
    actsForAccounts: peopleOrigin ? null : botItemPeopleOfChat(runtime, chatId),
    ...(peopleOrigin ? { peopleOrigin } : {}),
    // Read only by writes that make an item or ask on one: it lists the bot's thread chats and runs.
    get source() {
      return runtime.botItems.chatSource(bot, chatId, root, record?.conversationName ?? null)
    }
  }
}
