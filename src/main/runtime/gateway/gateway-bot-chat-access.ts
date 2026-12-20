import type { Bot } from '../../../shared/bot-types'
import { actsForOwner, OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { botHome } from '../../../shared/bots/bot-home-of'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { isBotBackgroundRun, type BotBackgroundRuns } from '../../bots/bot-background-run-records'
import { botHomeRootOf } from '../../bots/bot-home-chat-name'
import { findLinkForSession } from '../../external-conversations/external-conversation-links'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { RpcContext } from '../rpc/core'
import { ownsHostReadMarks } from '../../bots/team-share/teammate-rules'
import { gatewayNetworkEnabled } from './gateway-switches'

export type BotChatRuntime = Pick<KnotportRuntimeService, 'getOrchestrationDb'> & {
  bots: Pick<KnotportRuntimeService['bots'], 'enabled' | 'list'>
  lookAround: BotBackgroundRuns
}

function localBotChat(runtime: BotChatRuntime, sessionId: string) {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getConversation(sessionId)
  if (!host || record?.location.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    return
  }
  const bot = botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
  if (
    !bot ||
    isBotGroupMemberSession(record.sessionId) ||
    isBotBackgroundRun(runtime.lookAround, record)
  ) {
    return
  }
  const rootOf = botHomeRootOf(host)
  const root = rootOf(record.sessionId)
  const ownerHome = botHome(bot, 'owner')
  const isOwnerHome = ownerHome !== null && rootOf(ownerHome) === root
  return { bot, record, root, isOwnerHome }
}

export function gatewayMayMessageBotChat(
  runtime: BotChatRuntime,
  bot: Bot,
  sessionId: string
): boolean {
  const chat = localBotChat(runtime, sessionId)
  if (!chat || chat.bot.id !== bot.id) {
    return false
  }
  const audience = runtime.getOrchestrationDb().getBotConversationActsFor(chat.root)
  return !!audience && !audience.listHolder && actsForOwner(audience.actsFor)
}

export type GatewaySessionAudience = Pick<
  KnotportRuntimeService,
  'chatTabPersonOf' | 'chatTabPeople' | 'getOrchestrationDb'
>

export function gatewayOwnerSession(runtime: GatewaySessionAudience, sessionId: string): boolean {
  const host = getStructuredAgentSessionHost()
  if (
    !host ||
    isBotGroupMemberSession(sessionId) ||
    runtime.chatTabPersonOf(sessionId) !== 'owner'
  ) {
    return false
  }
  const root = botHomeRootOf(host)(sessionId)
  const audience = runtime.getOrchestrationDb().getBotConversationActsFor(root)
  return (
    !audience?.listHolder &&
    (!audience || actsForOwner(audience.actsFor)) &&
    runtime.chatTabPeople(sessionId).every((person) => person === 'owner')
  )
}

/** Builds used an unrecorded Home-workspace chat for the owner. Teammate chats had an audience
 * from creation. Skip external threads and any chat with a teammate tab before backfilling. */
export function observeGatewayDesktopChatOpen(
  { runtime, caller, callerScope }: Pick<RpcContext, 'runtime' | 'caller' | 'callerScope'>,
  sessionId: string
): void {
  if (
    !gatewayNetworkEnabled() ||
    caller?.kind !== 'desktop' ||
    (callerScope && callerScope.kind !== 'owner')
  ) {
    return
  }
  try {
    const chat = localBotChat(runtime, sessionId)
    if (!chat) {
      return
    }
    const db = runtime.getOrchestrationDb()
    if (db.getBotConversationActsFor(chat.root)) {
      return
    }
    const ids = new Set([chat.root, chat.record.sessionId])
    for (const id of ids) {
      if (
        runtime.chatTabPersonOf(id) !== 'owner' ||
        runtime.chatTabPeople(id).some((person) => person !== 'owner') ||
        (!chat.isOwnerHome && findLinkForSession(runtime.requireStore(), id))
      ) {
        return
      }
    }
    db.recordBotConversationActsFor(chat.root, { actsFor: [...OWNER_ACTS_FOR] })
  } catch (error) {
    console.warn('[gateway] Could not confirm the owner of a desktop bot chat:', error)
  }
}

/** Only a retained reply the reader names can move the owner's shared receipt. */
async function observeBotRepliesSeen(
  context: RpcContext,
  replies: readonly { sessionId: string; turnId: string }[]
): Promise<void> {
  const { callerScope, runtime } = context
  const host = getStructuredAgentSessionHost()
  if (!host || !ownsHostReadMarks(callerScope)) {
    return
  }
  for (const { sessionId, turnId } of replies) {
    // The serialized command checks the retained ID after any reply write already queued.
    if (localBotChat(runtime, sessionId)) {
      await host.deps.store.updateRecord(sessionId, { kind: 'read-bot-reply', turnId })
    }
  }
}

export async function observeBotChatsSeen(
  context: RpcContext,
  ids: readonly string[],
  replies?: readonly { sessionId: string; turnId: string }[]
): Promise<void> {
  for (const id of ids) {
    context.runtime.markBotThreadSeen(id, context.callerScope)
    observeGatewayDesktopChatOpen(context, id)
  }
  if (replies?.length) {
    await observeBotRepliesSeen(context, replies)
  }
}
