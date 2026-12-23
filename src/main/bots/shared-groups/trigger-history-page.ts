// Finds the message a Bot turn answers and the messages up to it, however far back it is by now.
import type {
  ChatHistoryPage,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { ChatService } from '../../people/chat/chat-service'

const HISTORY_PAGE = 20
const HISTORY_MAX_MESSAGES = 80
const TRIGGER_SEARCH_PAGE = 100
const TRIGGER_SEARCH_MAX_PAGES = 10

/** The message a turn answers is gone or never reached this computer, so there is nothing to answer. */
export class TriggerMessageUnavailableError extends Error {
  constructor() {
    super('The message this Bot was asked to answer is no longer available.')
    this.name = 'TriggerMessageUnavailableError'
  }
}

export type LocatedTrigger = {
  trigger: MessageView
  messages: readonly MessageView[]
  /** Where the page before these messages starts, or null when nothing is older. */
  nextBeforeSequence: number | null
}

export type ReadHistoryPage = (options: {
  beforeSequence?: number
  limit: number
}) => Promise<ChatHistoryPage<unknown> | null>

/** The trigger and the messages up to it, oldest first. Without its sequence, pages back to find it.
 *  `throughSequence` also reads what came after it, up to that message. */
async function readTriggerPage(
  readPage: ReadHistoryPage,
  triggerMessageId: ServerMessageId,
  knownSequence: number | undefined,
  throughSequence: number | undefined
): Promise<LocatedTrigger | null> {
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
  const last = Math.max(sequence, throughSequence ?? sequence)
  const page = await readPage({ beforeSequence: last + 1, limit: HISTORY_PAGE })
  const messages = page?.messages ?? []
  const trigger = messages.find(isTrigger)
  return trigger
    ? { trigger, messages, nextBeforeSequence: page?.hasMore ? page.nextBeforeSequence : null }
    : null
}

export async function locateTrigger(
  chat: Pick<ChatService, 'syncNow'>,
  readPage: ReadHistoryPage,
  triggerMessageId: ServerMessageId,
  sequence: number | undefined,
  throughSequence?: number
): Promise<LocatedTrigger> {
  const local = await readTriggerPage(readPage, triggerMessageId, sequence, throughSequence)
  if (local) {
    return local
  }
  // A run can be claimed before its message has synced here.
  await chat.syncNow()
  const synced = await readTriggerPage(readPage, triggerMessageId, sequence, throughSequence)
  if (!synced) {
    throw new TriggerMessageUnavailableError()
  }
  return synced
}

export async function readNewestAsTrigger(
  readPage: ReadHistoryPage
): Promise<Omit<LocatedTrigger, 'trigger'> & { trigger: MessageView | undefined }> {
  const page = await readPage({ limit: HISTORY_PAGE })
  const messages = page?.messages ?? []
  return {
    trigger: messages.findLast((m) => m.serverSeq !== null),
    messages,
    nextBeforeSequence: page?.hasMore ? page.nextBeforeSequence : null
  }
}

/** Reads further back while `isEnough` says no, so a busy chat still fills a Bot's history. */
export async function readOlderUntil(
  readPage: ReadHistoryPage,
  located: Pick<LocatedTrigger, 'messages' | 'nextBeforeSequence'>,
  isEnough: (messages: readonly MessageView[]) => boolean
): Promise<readonly MessageView[]> {
  let messages = located.messages
  let before = located.nextBeforeSequence
  while (before !== null && messages.length < HISTORY_MAX_MESSAGES && !isEnough(messages)) {
    const page = await readPage({ beforeSequence: before, limit: HISTORY_PAGE })
    if (!page?.messages.length) {
      break
    }
    messages = [...page.messages, ...messages]
    before = page.hasMore ? page.nextBeforeSequence : null
  }
  return messages
}
