import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { GATEWAY_THREAD_TEXT_LIMIT } from '../../../shared/gateway/gateway-network-v1'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from '../rpc/dispatcher'
import { gatewayMayMessageBotChat } from './gateway-bot-chat-access'
import { gatewayGrantRefusal } from './gateway-network-error'

export type GatewayThreadMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  at: number
  /** The text was cut to fit; the whole message is on the computer. */
  cut?: true
}

export type GatewayThread = {
  conversationId: string
  botTurnEpoch?: string
  steerIntoTurnItemId?: string
  running: boolean
  messages: GatewayThreadMessage[]
}

const dispatchers = new WeakMap<KnotportRuntimeService, Promise<RpcDispatcher>>()

function messageOf(item: unknown): GatewayThreadMessage | undefined {
  if (!item || typeof item !== 'object') {
    return undefined
  }
  const { itemId, observedAt, body } = item as {
    itemId?: unknown
    observedAt?: unknown
    body?: { kind?: unknown; role?: unknown; blocks?: unknown }
  }
  if (
    typeof itemId !== 'string' ||
    body?.kind !== 'message' ||
    (body.role !== 'user' && body.role !== 'assistant') ||
    !Array.isArray(body.blocks)
  ) {
    return undefined
  }
  // Only what was said: tool calls, their output and images stay on the computer.
  const text = body.blocks
    .flatMap((block: { type?: unknown; text?: unknown }) =>
      block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []
    )
    .join('\n\n')
    .trim()
  if (!text) {
    return undefined
  }
  const cut = text.length > GATEWAY_THREAD_TEXT_LIMIT
  return {
    id: itemId,
    role: body.role,
    text: cut ? text.slice(0, GATEWAY_THREAD_TEXT_LIMIT) : text,
    at: typeof observedAt === 'number' ? observedAt : 0,
    ...(cut ? { cut: true as const } : {})
  }
}

/** What the owner and one of their bots said in a chat, newest last, for a phone the owner granted.
 *  The same chats `readGatewayBotChats` lists; any other conversation is refused. */
export async function readGatewayThread(
  runtime: KnotportRuntimeService,
  conversationId: string,
  limit: number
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
      ? (response.result as { items?: unknown; page?: { items?: unknown } })
      : undefined
  const items = result?.items ?? result?.page?.items
  if (!Array.isArray(items)) {
    throw new Error('The chat could not be read.')
  }
  return {
    conversationId,
    ...(observed && work
      ? { botTurnEpoch: work.cursor.epoch, steerIntoTurnItemId: observed.item.itemId }
      : {}),
    running: record.lastTurn?.state === 'open',
    messages: items.flatMap((item) => messageOf(item) ?? [])
  }
}
