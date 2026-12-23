// Finds the message a Bot turn answers and the messages up to it, however far back it is by now.
import type {
  ChatHistoryPage,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { ChatService } from '../../people/chat/chat-service'

const HISTORY_PAGE = 20
const TRIGGER_SEARCH_PAGE = 100
const TRIGGER_SEARCH_MAX_PAGES = 10

/** The message a turn answers is gone or never reached this computer, so there is nothing to answer. */
export class TriggerMessageUnavailableError extends Error {
  constructor() {
    super('The message this Bot was asked to answer is no longer available.')
    this.name = 'TriggerMessageUnavailableError'
  }
}

export type ReadHistoryPage = (options: {
  beforeSequence?: number
  limit: number
}) => Promise<ChatHistoryPage<unknown> | null>

/** The trigger and the messages up to it, oldest first. Without its sequence, pages back to find it. */
async function readTriggerPage(
  readPage: ReadHistoryPage,
  triggerMessageId: ServerMessageId,
  knownSequence: number | undefined
): Promise<{ trigger: MessageView; messages: readonly MessageView[] } | null> {
  const isTrigger = (m: MessageView): boolean => m.serverId === triggerMessageId && !m.deletedAt
  let sequence = knownSequence || null
  let before: number | null = null
  for (let page = 0; sequence === null && page < TRIGGER_SEARCH_MAX_PAGES; page++) {
    const found: ChatHistoryPage<unknown> | null = await readPage({
      limit: TRIGGER_SEARCH_PAGE,
      ...(before === null ? {} : { beforeSequence: before })
    })
    sequence = found?.messages.find(isTrigger)?.serverSeq ?? null
    before = found?.hasMore ? found.nextBeforeSequence : null
    if (before === null) {
      break
    }
  }
  if (sequence === null) {
    return null
  }
  const messages =
    (await readPage({ beforeSequence: sequence + 1, limit: HISTORY_PAGE }))?.messages ?? []
  const trigger = messages.find(isTrigger)
  return trigger ? { trigger, messages } : null
}

export async function locateTrigger(
  chat: Pick<ChatService, 'syncNow'>,
  readPage: ReadHistoryPage,
  triggerMessageId: ServerMessageId,
  sequence: number | undefined
): Promise<{ trigger: MessageView; messages: readonly MessageView[] }> {
  const local = await readTriggerPage(readPage, triggerMessageId, sequence)
  if (local) {
    return local
  }
  // A run can be claimed before its message has synced here.
  await chat.syncNow()
  const synced = await readTriggerPage(readPage, triggerMessageId, sequence)
  if (!synced) {
    throw new TriggerMessageUnavailableError()
  }
  return synced
}

export async function readNewestAsTrigger(
  readPage: ReadHistoryPage
): Promise<{ trigger: MessageView | undefined; messages: readonly MessageView[] }> {
  const messages = (await readPage({ limit: HISTORY_PAGE }))?.messages ?? []
  return { trigger: messages.findLast((m) => m.serverSeq !== null), messages }
}
