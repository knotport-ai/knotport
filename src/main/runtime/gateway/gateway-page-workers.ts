// The workers a page's updates are about, and which of its rows are about one whose end can't be told.
import type { AgentSessionHistoryPage } from '../../../shared/agent-session/agent-session-wire'
import type { AgentMessageSender } from '../../../shared/agent-session/journal/agent-session-message-source'
import { agentMessageSessionWorker } from '../../../shared/agent-session/view/messages/agent-message-dispatch'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import {
  readBotStatusFacts,
  type BotStatusFacts
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import type { KnotportRuntimeService } from '../knotport-runtime'
import {
  readSessionDispatchIdsNamed,
  type SessionMailSender
} from '../orchestration/db/dispatch-context/session-sender-dispatches'
import { tellsOfWorkers } from './gateway-status-groups'

type Items = AgentSessionHistoryPage['items']
export type GatewayPageWorkers = {
  workers: readonly OrchestrationSessionWorker[]
} & GatewayWorkerRows

export type GatewayWorkerRows = {
  /** Which worker and item each row is about. */
  facts: BotStatusFacts
  /** Rows about a worker nobody can say didn't fail. */
  unsure: ReadonlySet<string>
}

const DISPATCH_ADDRESS = 'dispatch:'
/** The most workers of a page that are looked up, whether it names them or only who sent their mail. Each
 *  lookup finds one at most. */
const MAX_LOOKUPS = 160

const couldNotRead = (): void =>
  console.warn("[gateway] A chat's workers could not be read for a phone.")

/** The newest workers of a chat; it still reads when they can't be told. */
export async function readGatewayRecentWorkers(
  runtime: KnotportRuntimeService,
  conversationId: string,
  items: Items
): Promise<OrchestrationSessionWorker[] | null> {
  if (!tellsOfWorkers(items)) {
    return []
  }
  try {
    const { readSessionWorkers } =
      await import('../rpc/methods/orchestration/worker/session-workers-method')
    return await readSessionWorkers(runtime, conversationId, { lostTerminalsEnded: true })
  } catch {
    couldNotRead()
    return null
  }
}

/** The worker one of a mail's senders was when it wrote. */
const workerOfSender = (
  { timestamp }: NativeChatMessage,
  sender: AgentMessageSender,
  workers: readonly OrchestrationSessionWorker[]
): OrchestrationSessionWorker | undefined =>
  agentMessageSessionWorker(
    { from: { kind: 'agent', senders: [sender], orchestration: null }, timestamp },
    workers
  )

type OlderWorkers = {
  workers: OrchestrationSessionWorker[]
  /** Rows that name one that wasn't looked up. */
  overflow: ReadonlySet<string>
  /** Whether each Dispatch that was found has its worker among them. */
  allFound: boolean
}

/** The workers the page names that aren't among the newest, those of its newest rows first. */
async function readOlderWorkers(
  runtime: KnotportRuntimeService,
  conversationId: string,
  messages: readonly NativeChatMessage[],
  recent: readonly OrchestrationSessionWorker[]
): Promise<OlderWorkers> {
  const known = new Set(recent.map(({ dispatchId }) => dispatchId))
  const dispatchIds = new Set<string>()
  const senders: SessionMailSender[] = []
  const overflow = new Set<string>()
  const isRoom = (message: NativeChatMessage): boolean => {
    if (dispatchIds.size + senders.length < MAX_LOOKUPS) {
      return true
    }
    overflow.add(message.id)
    return false
  }
  const names = (message: NativeChatMessage, dispatchId: string): void => {
    if (!known.has(dispatchId) && !dispatchIds.has(dispatchId) && isRoom(message)) {
      dispatchIds.add(dispatchId)
    }
  }
  for (const message of messages.toReversed()) {
    if (message.agentStartDispatchId) {
      names(message, message.agentStartDispatchId)
      continue
    }
    for (const sender of message.from?.senders ?? []) {
      const { address, terminalHandle, knotportSessionId } = sender.party
      if (address.startsWith(DISPATCH_ADDRESS)) {
        names(message, address.slice(DISPATCH_ADDRESS.length))
      } else if (message.timestamp && !workerOfSender(message, sender, recent) && isRoom(message)) {
        const handles = new Set([address, ...(terminalHandle ? [terminalHandle] : [])])
        senders.push({ handles: [...handles], knotportSessionId, sentAt: message.timestamp })
      }
    }
  }
  if (dispatchIds.size === 0 && senders.length === 0) {
    return { workers: [], overflow, allFound: true }
  }
  const ids = readSessionDispatchIdsNamed(runtime.getOrchestrationDb(), conversationId, {
    dispatchIds: [...dispatchIds],
    senders
  }).filter((id) => !known.has(id))
  const { readDispatchWorkers } =
    await import('../rpc/methods/orchestration/worker/session-workers-method')
  const workers = await readDispatchWorkers(runtime, ids, { lostTerminalsEnded: true })
  const found = new Set(workers.map(({ dispatchId }) => dispatchId))
  return { workers, overflow, allFound: ids.every((id) => found.has(id)) }
}

/** What the rows tell of workers. `overflow`: rows that name one that wasn't looked up. `allRead`: every
 *  other sender was looked up, and every worker that was found is among `workers`. */
export function gatewayWorkerRows(
  messages: readonly NativeChatMessage[],
  workers: readonly OrchestrationSessionWorker[],
  { overflow, allRead }: { overflow: ReadonlySet<string>; allRead: boolean }
): GatewayWorkerRows {
  const known = new Set(workers.map(({ dispatchId }) => dispatchId))
  // Mail one of whose senders nobody can tell of. A Dispatch is only told by its own record: the chat it
  // ran in may have run others, and would say how one of those ended.
  const isUntold = (message: NativeChatMessage): boolean =>
    overflow.has(message.id) ||
    (message.from?.senders ?? []).some(
      ({ party: { address } }) =>
        address.startsWith(DISPATCH_ADDRESS) && !known.has(address.slice(DISPATCH_ADDRESS.length))
    )
  // A start names its worker. Other mail is only about one when that is known of each of its senders: told
  // by the one the page saw start, it would say how that one ended for all of them.
  const isOfOne = (message: NativeChatMessage): boolean =>
    message.agentStartDispatchId !== undefined ||
    (!isUntold(message) &&
      ((message.from?.senders.length ?? 0) < 2 ||
        agentMessageSessionWorker(message, workers) !== undefined))
  const facts = readBotStatusFacts(
    messages.map((message) => (isOfOne(message) ? message : { ...message, from: undefined })),
    workers
  )
  const isUnsure = (message: NativeChatMessage): boolean => {
    const worker = facts.workerOf(message)
    if (worker || facts.dispatchOf(message) !== undefined) {
      // Only the last row about a worker tells how it ended.
      return facts.endsWorker(message) && (!worker || worker.state === 'unverifiable')
    }
    if (isUntold(message)) {
      return true
    }
    const senders = message.from?.senders ?? []
    return senders.some((sender) => {
      const own = workerOfSender(message, sender, workers)
      if (own) {
        return own.state === 'failed' || own.state === 'unverifiable'
      }
      // A host that doesn't say what a sender is to the chat leaves it to the lookup. That finding nothing
      // makes it no worker of the chat's only when it alone wrote.
      return sender.relation === undefined
        ? !allRead || senders.length > 1
        : sender.relation === 'worker'
    })
  }
  return { facts, unsure: new Set(messages.filter(isUnsure).map(({ id }) => id)) }
}

/** The workers as a page above left them: one that ended since is told of further down. A failed one
 *  stays failed, as this page may be the last that tells of it. */
function workersAsOf(
  workers: readonly OrchestrationSessionWorker[],
  newest: Items[number] | undefined
): OrchestrationSessionWorker[] {
  return workers.map((worker) =>
    worker.state !== 'failed' &&
    worker.settledAt !== null &&
    worker.settledAt > (newest?.observedAt ?? 0)
      ? { ...worker, state: 'working', settledAt: null, summary: undefined }
      : worker
  )
}

/** Every worker the page's `messages` name, however many the chat started since. */
export async function readGatewayPageWorkers(
  runtime: KnotportRuntimeService,
  conversationId: string,
  items: Items,
  messages: readonly NativeChatMessage[],
  isAbove: boolean
): Promise<GatewayPageWorkers> {
  const recent = await readGatewayRecentWorkers(runtime, conversationId, items)
  let older: OlderWorkers | null = null
  try {
    older = recent && (await readOlderWorkers(runtime, conversationId, messages, recent))
  } catch {
    couldNotRead()
  }
  const told = [...(recent ?? []), ...(older?.workers ?? [])]
  const workers = isAbove ? workersAsOf(told, items.at(-1)) : told
  const overflow = older?.overflow ?? new Set<string>()
  return {
    workers,
    ...gatewayWorkerRows(messages, workers, { overflow, allRead: older?.allFound ?? false })
  }
}
