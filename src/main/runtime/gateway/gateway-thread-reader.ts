import { projectPairedHistory } from '../rpc/methods/bots-attachments-owner'
import type {
  AgentSessionHistoryPage,
  AgentSessionHistoryResult
} from '../../../shared/agent-session/agent-session-wire'
import type { AgentJournalCursor } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import {
  GATEWAY_GOAL_CARDS_VERSION,
  GATEWAY_THREAD_TEXT_LIMIT,
  type GatewayThreadRequest
} from '../../../shared/gateway/gateway-network-v1'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { sanitizeStepLabel } from '../../bots/shared-groups/step-label-sanitizer'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from '../rpc/dispatcher'
import { gatewayMayMessageBotChat } from './gateway-bot-chat-access'
import { gatewayGrantRefusal } from './gateway-network-error'
import { inheritedRowIds } from './gateway-inherited-rows'

import { tellsOfWorkers, withGatewayStatusGroups } from './gateway-status-groups'
import {
  visibleGatewayMessageText,
  visibleThreadRows,
  type GatewayThreadMessage
} from './gateway-visible-thread'
export type { GatewayThreadMessage } from './gateway-visible-thread'

export type GatewayThreadQueuedMessage = {
  id: string
  text: string
  position: number
  state: 'waiting' | 'returned'
  paused?: boolean
}

export type GatewayThread = {
  conversationId: string
  botTurnEpoch?: string
  steerIntoTurnItemId?: string
  running: boolean
  activeTurn?: { itemId: string; startedAt: number; stepLabel?: string }
  activityVersion: 1
  /** Only for a phone that asked: `messages` holds the chat's goal cards too, if it has any. */
  goalCardsVersion?: typeof GATEWAY_GOAL_CARDS_VERSION
  messages: GatewayThreadMessage[]
  /** Whether the journal holds entries before this page. Messages cannot tell: most entries are
   *  tool calls, which are not listed. */
  hasOlderHistory?: boolean
  /** Where a `before` history read continues from; absent when the page is empty. */
  oldestHistoryCursor?: AgentJournalCursor
  queuedMessages?: GatewayThreadQueuedMessage[]
  queuePaused?: boolean
  fence?: number
}

function threadQueue(page: AgentSessionHistoryPage) {
  if (page.queuedMessages === undefined && page.queuePause === undefined) {
    return {}
  }
  const queuedMessages: GatewayThreadQueuedMessage[] = []
  for (const { body, messageId, position, state, paused } of page.queuedMessages ?? []) {
    const text = visibleGatewayMessageText(body)
    if (
      text ||
      (text === '' &&
        (body.fileUploads?.length ||
          body.voice ||
          body.blocks.some(({ type }) => type === 'image-ref')))
    ) {
      queuedMessages.push({
        id: messageId,
        text: sliceAtCodeUnitLimit(text, GATEWAY_THREAD_TEXT_LIMIT),
        position,
        state,
        ...(paused ? { paused } : {})
      })
    }
  }
  return { queuedMessages, queuePaused: Boolean(page.queuePause) }
}

function activeThreadTurn(
  items: AgentSessionHistoryPage['items'],
  itemId: string,
  startedAt: number
): NonNullable<GatewayThread['activeTurn']> {
  const tool = items.findLast(
    ({ turnScope, body }) =>
      turnScope?.kind === 'turn' && turnScope.turnItemId === itemId && body.kind === 'tool-call'
  )?.body
  return {
    itemId,
    startedAt,
    stepLabel: sanitizeStepLabel(
      tool?.kind === 'tool-call' ? { kind: 'tool', toolName: tool.name } : undefined
    )
  }
}

/** The workers a page's updates are about; a chat still reads when they can't be told. */
async function threadWorkers(
  runtime: KnotportRuntimeService,
  conversationId: string,
  items: AgentSessionHistoryPage['items']
): Promise<OrchestrationSessionWorker[]> {
  if (!tellsOfWorkers(items)) {
    return []
  }
  try {
    const { readSessionWorkers } =
      await import('../rpc/methods/orchestration/worker/session-workers-method')
    return await readSessionWorkers(runtime, conversationId, { lostTerminalsEnded: true })
  } catch {
    console.warn("[gateway] A chat's workers could not be read for a phone.")
    return []
  }
}

const dispatchers = new WeakMap<KnotportRuntimeService, Promise<RpcDispatcher>>()

/** What the owner and one of their bots said in a chat, newest last, for a phone the owner granted.
 *  The same chats `readGatewayBotChats` lists; any other conversation is refused. */
export async function readGatewayThread(
  runtime: KnotportRuntimeService,
  conversationId: string,
  limit: number,
  isCurrentOwner: () => boolean,
  asks: Pick<GatewayThreadRequest, 'goalCardsVersion'> = {}
): Promise<GatewayThread> {
  const record = readAgentSessionRecordStore()?.getRecord(conversationId)
  const bot =
    record && runtime.bots.enabled()
      ? botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
      : undefined
  if (!record || !bot || !gatewayMayMessageBotChat(runtime, bot, conversationId)) {
    throw gatewayGrantRefusal()
  }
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
      ? (response.result as AgentSessionHistoryPage | AgentSessionHistoryResult)
      : undefined
  const rawPage = result && ('page' in result ? result.page : result)
  if (!rawPage || !Array.isArray(rawPage.items) || rawPage.sessionId !== conversationId) {
    throw new Error('The chat could not be read.')
  }
  const page = await projectPairedHistory(conversationId, rawPage)
  const work = await getStructuredAgentSessionHost()?.currentWork(conversationId)
  const observed = work?.activeTurn()
  const latest = page.latestTurn
  const activeTurn =
    observed?.item.body.kind === 'turn'
      ? activeThreadTurn(
          page.items,
          observed.item.itemId,
          observed.item.body.startedAt ?? observed.item.observedAt
        )
      : !work && latest?.turn.state === 'running'
        ? activeThreadTurn(page.items, latest.itemId, latest.turn.startedAt ?? latest.observedAt)
        : undefined
  const workers = await threadWorkers(runtime, conversationId, page.items)
  const goalCards =
    asks.goalCardsVersion === GATEWAY_GOAL_CARDS_VERSION
      ? { botId: bot.id, inherited: await inheritedRowIds(conversationId, page.items) }
      : undefined
  if (!isCurrentOwner()) {
    throw gatewayGrantRefusal()
  }
  const rows = visibleThreadRows(page.items, latest, goalCards)
  return {
    conversationId,
    ...(observed && work
      ? { botTurnEpoch: work.cursor.epoch, steerIntoTurnItemId: observed.item.itemId }
      : {}),
    running: activeTurn !== undefined || record.lastTurn?.state === 'open',
    ...(activeTurn ? { activeTurn } : {}),
    activityVersion: 1,
    ...(goalCards ? { goalCardsVersion: GATEWAY_GOAL_CARDS_VERSION } : {}),
    messages: withGatewayStatusGroups(rows, page.items, workers),
    hasOlderHistory: page.hasOlder,
    ...(page.window.oldest ? { oldestHistoryCursor: page.window.oldest } : {}),
    ...threadQueue(page),
    ...(page.fence !== undefined && page.fence > 0 ? { fence: page.fence } : {})
  }
}
