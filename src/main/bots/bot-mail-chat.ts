// Where an agent's mail meant for one of its chats lands: that chat while it takes mail, else the Home
// Chat of the person it was for, including the reports of workers a room member started once that
// member's chat closes. Knotport's check-backs reach a chat only while it is open in a tab: one closed,
// unreachable or running only in the background is where nobody looks, so they go to Home Chat.
import type { Bot } from '../../shared/bot-types'
import type { BotGroupMember } from '../../shared/bots/bot-group'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import { handOverCoordinatorChatRuns } from '../runtime/orchestration/db/runs/run-coordinator-handover'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { closeStructuredAgentSessionChild } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import { botChatTakingMail, botChatTakingMailNow } from '../runtime/rpc/methods/bots-chats'
import { runtimeBotChats } from './bot-chat-session'
import { botHomeOfChat } from './bot-conversation-acts-for'
import { botHome } from '../../shared/bots/bot-home-of'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { sessionTabPlaceCheck } from '../runtime/orchestration/mailbox/routing/structured-session-mail-address'

/** The session mail for `chatId` reaches; its person's Home Chat once that chat takes none (a room
 *  deleted or left, a chat closed), so item changes and worker reports are never left without a reader. */
export async function botMailSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  chatId: string
): Promise<string> {
  const original = await botChatTakingMail(runtime, bot, chatId)
  if (original) {
    return original.sessionId
  }
  return botHomeMailSession(runtime, bot, botHomeOfChat(runtime, bot, chatId))
}

/** The session a check-back on an item of `chatId` reaches: that chat while it is open in a tab, else
 *  its person's Home Chat. Other item mail keeps `botMailSession`'s routing. */
export async function botCheckBackMailSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  chatId: string
): Promise<string> {
  const original = await botChatTakingMail(runtime, bot, chatId)
  const store = original ? readAgentSessionRecordStore() : null
  if (original && store && sessionTabPlaceCheck(store)(original.sessionId) === 'tab') {
    return original.sessionId
  }
  return botHomeMailSession(runtime, bot, botHomeOfChat(runtime, bot, chatId))
}

/** The chat `botMailSession` names while one is open, making none: null when neither takes mail. */
export async function openBotMailSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  chatId: string
): Promise<string | null> {
  const original = await botChatTakingMail(runtime, bot, chatId)
  if (original) {
    return original.sessionId
  }
  const home = botHome(bot, botHomeOfChat(runtime, bot, chatId))
  return (home && botChatTakingMailNow(runtime, bot, home)?.sessionId) || null
}

/** The Home Chat session that takes the bot's mail now. */
export async function botHomeMailSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  homeOf: ReturnType<typeof botHomeOfChat> = 'owner'
): Promise<string> {
  const home = await runtimeBotChats(runtime).ensure(bot.id, homeOf)
  return botChatTakingMailNow(runtime, bot, home)?.sessionId ?? home
}

/** The same, as it stands: null when the bot has no Home Chat. It makes none and waits for nothing. */
export function botHomeMailSessionNow(runtime: KnotportRuntimeService, bot: Bot): string | null {
  const home = botHome(bot, 'owner')
  return home && (botChatTakingMailNow(runtime, bot, home)?.sessionId ?? home)
}

/** The destination still takes this mail after a claim; check and insert in the same turn. */
export function botMailSessionStillCurrent(
  runtime: KnotportRuntimeService,
  botId: string,
  chatId: string,
  sessionId: string
): boolean {
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    return false
  }
  const home = botHome(bot, botHomeOfChat(runtime, bot, chatId))
  const recipient =
    botChatTakingMailNow(runtime, bot, chatId) ?? (home && botChatTakingMailNow(runtime, bot, home))
  // The saved Home id can still name a retired chat while a reset creates its successor.
  return !!recipient && recipient.sessionId === sessionId
}

/** Closes a room member's chat. The workers it started still report, so its Runs go to the chat
 *  that reads the bot's mail for it now (Home Chat), as its items' mail does. */
export async function closeMemberChat(
  runtime: KnotportRuntimeService,
  member: BotGroupMember
): Promise<void> {
  // A closed host would skip the close, leaving the chat taking mail and its Runs where they are.
  await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  await closeStructuredAgentSessionChild(member.sessionId, { runtime })
  const db = runtime.getOrchestrationDb()
  const bot = runtime.bots.list().find((entry) => entry.id === member.botId)
  const from = member.sessionId
  if (
    !bot ||
    !isKnotportSessionId(from) ||
    db.runsBoundToCoordinator({ knotportSessionId: from, paneKey: null, terminalHandle: null })
      .length === 0
  ) {
    return
  }
  const to = await botMailSession(runtime, bot, from)
  if (isKnotportSessionId(to)) {
    handOverCoordinatorChatRuns(db, from, to)
  }
}
