// A chat's page as its journal has it, and whether the chat was only added to while a phone's answer
// was made from it. A page of a chat that was rewound or cleared meanwhile is never told.
import type {
  AgentSessionHistoryPage,
  AgentSessionHistoryResult
} from '../../../shared/agent-session/agent-session-wire'
import type { GatewayHistoryCursor } from '../../../shared/gateway/gateway-network-v1'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import type { JournalHistoryRevision } from '../../native-chat/agent-session-journal/journal-domain-history-revision'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from '../rpc/dispatcher'
import { projectPairedHistory } from '../rpc/methods/bots-attachments-owner'
import { GatewayNetworkRefusal } from './gateway-network-error'

export const gatewayCursorExpired = (): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal(
    'gateway_cursor_expired',
    'This chat has changed since. Read it again from its newest page.'
  )

const dispatchers = new WeakMap<KnotportRuntimeService, Promise<RpcDispatcher>>()

/** The one typed history route, as the desktop's own attached window reads it. */
function historyRoute(runtime: KnotportRuntimeService): Promise<RpcDispatcher> {
  let dispatcher = dispatchers.get(runtime)
  if (!dispatcher) {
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
  return dispatcher
}

/** The newest page of a chat, or the one above `before`. */
export async function readGatewayHistoryPage(
  runtime: KnotportRuntimeService,
  conversationId: string,
  limit: number,
  before?: GatewayHistoryCursor
): Promise<AgentSessionHistoryPage> {
  const dispatcher = await historyRoute(runtime)
  const response = await dispatcher.dispatch(
    {
      id: `gateway-thread:${conversationId}`,
      authToken: 'local-gateway',
      method: 'agentSession.history',
      params: {
        sessionId: conversationId,
        ...(before
          ? { direction: 'before', cursor: { epoch: before.epoch, sequence: before.sequence } }
          : { direction: 'tail' }),
        limit
      }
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
      ? (response.result as AgentSessionHistoryPage | AgentSessionHistoryResult)
      : undefined
  // The page a reset carries is the newest one, never the one above.
  if (before && result && 'ok' in result && !result.ok) {
    throw gatewayCursorExpired()
  }
  const page = result && ('page' in result ? result.page : result)
  if (!page || !Array.isArray(page.items) || page.sessionId !== conversationId) {
    throw new Error('The chat could not be read.')
  }
  return projectPairedHistory(conversationId, page)
}

export async function readGatewayHistoryRevision(
  runtime: KnotportRuntimeService,
  conversationId: string
): Promise<JournalHistoryRevision> {
  // Read before the page is, so possibly before anything else opened the host.
  await runtime.ensureStructuredAgentSessionHost()
  const reads = await getStructuredAgentSessionHost()?.journalReads(conversationId)
  if (!reads) {
    throw new Error('The chat could not be read.')
  }
  return reads.historyRevision()
}

/** Whether what was read under the one still holds under the other. */
export const isSameGatewayHistory = (
  one: JournalHistoryRevision,
  other: JournalHistoryRevision
): boolean => one.epoch === other.epoch && one.revision === other.revision
