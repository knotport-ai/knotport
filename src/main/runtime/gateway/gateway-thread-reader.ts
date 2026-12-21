import { projectPairedHistory } from '../rpc/methods/bots-attachments-owner'
import type { AgentSessionHistoryPage } from '../../../shared/agent-session/agent-session-wire'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from '../rpc/dispatcher'
import { gatewayMayMessageBotChat } from './gateway-bot-chat-access'
import { gatewayGrantRefusal } from './gateway-network-error'

import { visibleThreadRows, type GatewayThreadMessage } from './gateway-visible-thread'
export type { GatewayThreadMessage } from './gateway-visible-thread'

export type GatewayThread = {
  conversationId: string
  botTurnEpoch?: string
  steerIntoTurnItemId?: string
  running: boolean
  activityVersion: 1
  messages: GatewayThreadMessage[]
}

const dispatchers = new WeakMap<KnotportRuntimeService, Promise<RpcDispatcher>>()

/** What the owner and one of their bots said in a chat, newest last, for a phone the owner granted.
 *  The same chats `readGatewayBotChats` lists; any other conversation is refused. */
export async function readGatewayThread(
  runtime: KnotportRuntimeService,
  conversationId: string,
  limit: number,
  isCurrentOwner: () => boolean
): Promise<GatewayThread> {
  const record = readAgentSessionRecordStore()?.getRecord(conversationId)
  const bot =
    record && runtime.bots.enabled()
      ? botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
      : undefined
  if (!record || !bot || !gatewayMayMessageBotChat(runtime, bot, conversationId)) {
    throw gatewayGrantRefusal()
  }
  const work = await getStructuredAgentSessionHost()?.currentWork?.(conversationId)
  const observed = work?.activeTurn()
  let dispatcher = dispatchers.get(runtime)
  if (!dispatcher) {
    // The one typed history route, as the desktop's own attached window reads it.
    dispatcher = import('../rpc/methods/structured-sessions/structured-agent-session').then(
      ({ STRUCTURED_AGENT_SESSION_METHODS }) =>
        new RpcDispatcher({
          runtime,
          methods: STRUCTURED_AGENT_SESSION_METHODS.filter(
            (route) => route.name === 'agentSession.history'
          )
        })
    )
    dispatchers.set(runtime, dispatcher)
  }
  const response = await (
    await dispatcher
  ).dispatch(
    {
      id: `gateway-thread:${conversationId}`,
      authToken: 'local-gateway',
      method: 'agentSession.history',
      params: { sessionId: conversationId, direction: 'tail', limit }
    },
    {
      clientId: 'gateway-thread-reader',
      caller: DESKTOP_RPC_CALLER,
      clientKind: 'runtime',
      clientCapabilities: DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES
    }
  )
  if (!response.ok) {
    console.warn(`[gateway] A chat could not be read for a phone (${response.error.code}).`)
  }
  // A tail read answers with the page itself, or with a reset that carries the page.
  const result =
    response.ok && response.result && typeof response.result === 'object'
      ? (response.result as {
          sessionId?: string
          items?: unknown
          page?: { sessionId?: string; items?: unknown }
        })
      : undefined
  const items = result?.items ?? result?.page?.items
  const source = result?.page?.sessionId ?? result?.sessionId
  if (!Array.isArray(items) || (source !== undefined && source !== conversationId)) {
    throw new Error('The chat could not be read.')
  }
  // The typed history route above produced these journal rows.
  const page = await projectPairedHistory(conversationId, {
    items: items as AgentSessionHistoryPage['items']
  })
  if (!isCurrentOwner()) {
    throw gatewayGrantRefusal()
  }
  return {
    conversationId,
    ...(observed && work
      ? { botTurnEpoch: work.cursor.epoch, steerIntoTurnItemId: observed.item.itemId }
      : {}),
    running: record.lastTurn?.state === 'open',
    activityVersion: 1,
    messages: visibleThreadRows(page.items)
  }
}
