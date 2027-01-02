import type { AgentSessionHistoryPage } from '../../../shared/agent-session/agent-session-wire'
import type { AgentJournalCursor } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import {
  GATEWAY_GOAL_CARDS_VERSION,
  GATEWAY_PRESENTATION_VERSION,
  GATEWAY_THREAD_TEXT_LIMIT,
  type GatewayHistoryCursor,
  type GatewayThreadRequest
} from '../../../shared/gateway/gateway-network-v1'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { sanitizeStepLabel } from '../../bots/shared-groups/step-label-sanitizer'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { gatewayMayMessageBotChat } from './gateway-bot-chat-access'
import { readGatewayPageAsks } from './gateway-answered-asks'
import { readGatewayPageTurns } from './gateway-edge-turns'
import { gatewayGrantRefusal } from './gateway-network-error'
import { inheritedRowIds } from './gateway-inherited-rows'
import { gatewayPageCards } from './gateway-page-cards'
import { gatewaySplitTurn } from './gateway-page-turns'
import { readGatewayPageWorkers, readGatewayRecentWorkers } from './gateway-page-workers'
import { gatewayPresentation } from './gateway-presentation'
import type { GatewayPresentation } from './gateway-presentation-types'
import { withGatewayStatusGroups } from './gateway-status-groups'
import {
  gatewayCursorExpired,
  isSameGatewayHistory,
  readGatewayHistoryPage,
  readGatewayHistoryRevision
} from './gateway-thread-history'
import {
  visibleGatewayMessageText,
  readVisibleThread,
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
  /** Only for a phone that asked, and only when the page can be told whole: `messages` as they draw. */
  presentation?: GatewayPresentation
  /** The cursor a page above was asked for with. Such a page tells nothing of the chat as it is now but
   *  `running`: no turn, queue or fence. A turn that began above the newest page may be on both, by the
   *  same id: the newer page's row counts. */
  before?: GatewayHistoryCursor
  /** Whether the journal holds entries before this page. Messages cannot tell: most entries are
   *  tool calls, which are not listed. */
  hasOlderHistory?: boolean
  /** Where a `before` history read continues from; absent when the page is empty. `revision` only for a
   *  phone that asked for the presentation, which is the one that can read further up. */
  oldestHistoryCursor?: AgentJournalCursor | GatewayHistoryCursor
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

/** The chat and its bot, for as long as the owner's phone may read it. */
function ownersChat(runtime: KnotportRuntimeService, conversationId: string) {
  const record = readAgentSessionRecordStore()?.getRecord(conversationId)
  const bot =
    record && runtime.bots.enabled()
      ? botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
      : undefined
  if (!record || !bot || !gatewayMayMessageBotChat(runtime, bot, conversationId)) {
    throw gatewayGrantRefusal()
  }
  return { bot, record }
}

type Asked = Pick<GatewayThreadRequest, 'goalCardsVersion' | 'presentationVersion' | 'before'>
type ThreadRead = {
  runtime: KnotportRuntimeService
  conversationId: string
  limit: number
  isCurrentOwner: () => boolean
  asked: Asked
}

/** How often the newest page is read again when the chat is rewound while it is read. */
const MAX_READS = 3

/** What the owner and one of their bots said in a chat, newest last, for a phone the owner granted.
 *  The same chats `readGatewayBotChats` lists; any other conversation is refused. */
export async function readGatewayThread(
  runtime: KnotportRuntimeService,
  conversationId: string,
  limit: number,
  isCurrentOwner: () => boolean,
  asked: Asked = {}
): Promise<GatewayThread> {
  const read = { runtime, conversationId, limit, isCurrentOwner, asked }
  if (asked.presentationVersion !== GATEWAY_PRESENTATION_VERSION) {
    const tell = await readPage(read)
    return tell()
  }
  for (let reads = 0; reads < MAX_READS; reads += 1) {
    const thread = await readPresentedPage(read)
    if (thread) {
      return thread
    }
  }
  throw new Error('The chat was rewound while it was read.')
}

function currentOwnersChat({ runtime, conversationId, isCurrentOwner }: ThreadRead) {
  if (!isCurrentOwner()) {
    throw gatewayGrantRefusal()
  }
  return ownersChat(runtime, conversationId)
}

/** Null when the chat's newest page has to be read again: some of it was taken back meanwhile. */
async function readPresentedPage(read: ThreadRead): Promise<GatewayThread | null> {
  const { runtime, conversationId, asked } = read
  const { bot, record } = currentOwnersChat(read)
  const forkedAt = JSON.stringify(record.forkedFrom?.childBoundary)
  const started = await readGatewayHistoryRevision(runtime, conversationId)
  if (asked.before && !isSameGatewayHistory(asked.before, started)) {
    throw gatewayCursorExpired()
  }
  /** Reading a page takes a while, in which the chat may be given to someone else. */
  const mayRead = (): ReturnType<typeof ownersChat> => {
    const now = currentOwnersChat(read)
    if (now.bot.id !== bot.id) {
      throw gatewayGrantRefusal()
    }
    return now
  }
  const tell = await readPage(read, { mayRead, revision: started.revision })
  const now = await readGatewayHistoryRevision(runtime, conversationId)
  if (
    isSameGatewayHistory(started, now) &&
    forkedAt === JSON.stringify(mayRead().record.forkedFrom?.childBoundary)
  ) {
    // Nothing is waited for from here on: what the items said is checked again as the page is told.
    return tell()
  }
  if (asked.before) {
    throw gatewayCursorExpired()
  }
  return null
}

/** What a page is drawn from beside its rows. `asTold` is called as they are told, for what may have
 *  changed since it was read. */
async function readDrawnFrom(
  { runtime, conversationId, asked: { before } }: ThreadRead,
  page: AgentSessionHistoryPage,
  botId: string,
  mayRead: () => void
) {
  const cards = gatewayPageCards(page.items)
  const [told, turns] = await Promise.all([
    readGatewayPageWorkers(
      runtime,
      conversationId,
      page.items,
      cards.messages,
      before !== undefined
    ),
    readGatewayPageTurns(conversationId, page, cards)
  ])
  mayRead()
  const asks = await readGatewayPageAsks(runtime, botId, cards, turns.cards, mayRead)
  const asTold = () => ({
    ...told,
    cards,
    asks: asks(cards),
    silentTurns: turns.silentTurns(asks)
  })
  return { workers: told.workers, cards, asTold }
}

/** Reads all a page is told from, and then tells it when called. */
async function readPage(
  read: ThreadRead,
  presents?: { mayRead: () => void; revision: number }
): Promise<() => GatewayThread> {
  const { runtime, conversationId, limit, isCurrentOwner, asked } = read
  const { before } = asked
  const { bot, record } = ownersChat(runtime, conversationId)
  const page = await readGatewayHistoryPage(runtime, conversationId, limit, before)
  const work = await getStructuredAgentSessionHost()?.currentWork(conversationId)
  const observed = work?.activeTurn()
  // The newest turn is told by the newest page.
  const latest = before ? null : page.latestTurn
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
  const goalCards =
    asked.goalCardsVersion === GATEWAY_GOAL_CARDS_VERSION
      ? { botId: bot.id, inherited: await inheritedRowIds(conversationId, page.items) }
      : undefined
  const hasNewer = before !== undefined || page.hasNewer
  const drawnFrom =
    presents &&
    (await readDrawnFrom(read, { ...page, latestTurn: latest, hasNewer }, bot.id, presents.mayRead))
  const workers =
    drawnFrom?.workers ??
    (await readGatewayRecentWorkers(runtime, conversationId, page.items)) ??
    []
  return () => {
    if (!isCurrentOwner()) {
      throw gatewayGrantRefusal()
    }
    const splitTurn = presents && gatewaySplitTurn(page.items, latest, hasNewer)
    const visible = readVisibleThread(page.items, latest, goalCards, splitTurn)
    const presentation =
      drawnFrom && gatewayPresentation({ items: page.items, visible, ...drawnFrom.asTold() })
    const { oldest } = page.window
    const history: Omit<GatewayThread, 'conversationId' | 'running'> = {
      activityVersion: 1,
      ...(goalCards ? { goalCardsVersion: GATEWAY_GOAL_CARDS_VERSION } : {}),
      messages: withGatewayStatusGroups(visible.rows, page.items, workers, drawnFrom?.cards),
      ...(presentation ? { presentation } : {}),
      hasOlderHistory: page.hasOlder,
      ...(oldest
        ? {
            oldestHistoryCursor: presents ? { ...oldest, revision: presents.revision } : oldest
          }
        : {})
    }
    const running = activeTurn !== undefined || record.lastTurn?.state === 'open'
    if (before) {
      return { conversationId, before, running, ...history }
    }
    return {
      conversationId,
      ...(observed && work
        ? { botTurnEpoch: work.cursor.epoch, steerIntoTurnItemId: observed.item.itemId }
        : {}),
      running,
      ...(activeTurn ? { activeTurn } : {}),
      ...history,
      ...threadQueue(page),
      ...(page.fence !== undefined && page.fence > 0 ? { fence: page.fence } : {})
    }
  }
}
