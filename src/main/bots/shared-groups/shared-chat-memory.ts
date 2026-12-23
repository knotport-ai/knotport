// What a shared chat already asked its bot, and what the bot answered. A chat has one such memory, read the
// same for everyone in it, while each requester's turns keep to a session of their own: that session's tool
// output and private context never pass between people, and only words the chat itself still shows do.
import type { MessageView } from '../../../shared/conversations/chat-view'
import type { SharedBotRun } from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'
import type { SharedConversationHistoryEntry } from './conversation-attribution-prompt'
import { buildConversationHistoryEntries } from './conversation-history-entries'
import type { ConversationParticipants } from './conversation-participants'
import type { ReadHistoryPage } from './trigger-history-page'

export const SHARED_CHAT_MEMORY_MAX_TURNS = 12
const MEMORY_TEXT_MAX = 400

export type SharedChatMemoryTurn = {
  asked: SharedConversationHistoryEntry
  answered: SharedConversationHistoryEntry
}

export type SharedChatMemoryViewer = {
  /** The first message the requester may see. */
  visibleFromSequence: number
  /** When they joined, if nothing older is theirs to read; ISO time. */
  visibleFrom: string | null
}

function brief(entry: SharedConversationHistoryEntry): SharedConversationHistoryEntry {
  const { inReplyTo: _answers, ...rest } = entry
  const text = rest.body.replace(/\s+/g, ' ').trim()
  return {
    ...rest,
    body: text.length > MEMORY_TEXT_MAX ? `${text.slice(0, MEMORY_TEXT_MAX - 1)}…` : text
  }
}

/** Oldest first. The words are read from the chat now, so an edit shows and a deleted message is gone. */
export async function readSharedChatMemory(args: {
  /** The bot's answered requests before the quoted history, the latest first. */
  turns: readonly SharedBotRun[]
  viewer: SharedChatMemoryViewer
  participants: ConversationParticipants
  readPage: ReadHistoryPage
}): Promise<SharedChatMemoryTurn[]> {
  const { viewer, participants, readPage } = args
  const joinedAt = viewer.visibleFrom ? Date.parse(viewer.visibleFrom) : Number.NaN
  const readable = (message: MessageView): boolean =>
    !message.deletedAt &&
    (message.serverSeq ?? 0) >= viewer.visibleFromSequence &&
    !(Date.parse(message.createdAt) < joinedAt)
  const messageAt = async (sequence: number): Promise<MessageView | null> => {
    const page = await readPage({ beforeSequence: sequence + 1, limit: 1 })
    const message = page?.messages.find(({ serverSeq }) => serverSeq === sequence)
    return message && readable(message) ? message : null
  }
  const remembered = await Promise.all(
    args.turns.map(async ({ triggerSequence, replySequence }) => {
      if (replySequence === null) {
        return null
      }
      const [asked, answered] = await Promise.all([
        messageAt(triggerSequence),
        messageAt(replySequence)
      ])
      return asked && answered ? ([asked, answered] as const) : null
    })
  )
  const pairs = remembered.filter((pair) => pair !== null).toReversed()
  const entries = await buildConversationHistoryEntries({
    turns: pairs.flat().map((message) => ({ kind: 'message', message })),
    loaded: pairs.flat(),
    participants,
    // What a remembered message answered is not looked up: the memory stays as short as it reads.
    readPage: () => Promise.resolve(null)
  })
  return pairs.map((_, index) => ({
    asked: brief(entries[index * 2]!),
    answered: brief(entries[index * 2 + 1]!)
  }))
}
