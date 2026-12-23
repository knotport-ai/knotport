// Turns stored messages into history entries that say who spoke, to whom, and what they answered, so a
// Bot never has to guess whose words it reads.
import { burstHistoryMetadata, type BurstItem } from '../../../shared/conversations/burst-group'
import type { MessageView } from '../../../shared/conversations/chat-view'
import { historyMessageText } from './conversation-history-text'
import type { ConversationParticipant, ConversationParticipants } from './conversation-participants'
import type {
  SharedConversationHistoryEntry,
  SharedConversationHistoryReply
} from './conversation-attribution-prompt'
import type { ReadHistoryPage } from './trigger-history-page'

const REPLY_SNIPPET_MAX = 240
const REPLY_TARGET_LOOKBACK = 100

type ReplyReference = { messageId: string; snippet: string; authorKind: 'person' | 'bot' | null }

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function snippetOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > REPLY_SNIPPET_MAX ? `${line.slice(0, REPLY_SNIPPET_MAX - 1)}…` : line
}

/** What a message answers: a desktop quote, or the bare reply link other clients send. */
function replyReference(message: MessageView): ReplyReference | null {
  const quote = message.metadata?.quote
  if (quote && typeof quote === 'object' && !Array.isArray(quote)) {
    const record: Record<string, unknown> = { ...quote }
    const messageId = textOf(record.message_id ?? record.messageId)
    if (messageId) {
      const kind = record.sender_kind ?? record.senderKind
      return {
        messageId,
        snippet: snippetOf(textOf(record.snippet)),
        authorKind: kind === 'bot' || kind === 'person' ? kind : null
      }
    }
  }
  return message.replyToMessageId
    ? { messageId: message.replyToMessageId, snippet: '', authorKind: null }
    : null
}

/**
 * The author comes from the answered message itself. The name inside a quote was typed by the quoting
 * client, which may have put its user's private name for a contact there, or anyone's.
 */
function replyOf(
  message: MessageView,
  messagesById: ReadonlyMap<string, MessageView>,
  participants: ConversationParticipants
): SharedConversationHistoryReply | null {
  const reference = replyReference(message)
  if (!reference) {
    return null
  }
  const target = messagesById.get(reference.messageId)
  if (!target) {
    return {
      messageId: reference.messageId,
      sequence: null,
      author: null,
      authorKind: reference.authorKind,
      snippet: reference.snippet
    }
  }
  const author = participants.senderOf(target)
  return {
    messageId: reference.messageId,
    sequence: target.serverSeq,
    author,
    authorKind: author?.kind ?? null,
    snippet: target.deletedAt ? '' : snippetOf(historyMessageText(target))
  }
}

/** Whom a turn mentions, each once however many of its messages name them. */
function addresseesOf(
  messages: readonly MessageView[],
  participants: ConversationParticipants
): ConversationParticipant[] {
  const byId = new Map<string, ConversationParticipant>()
  for (const mention of messages.flatMap((message) => message.mentions ?? [])) {
    const target = participants.mentioned(mention)
    byId.set(target.id, target)
  }
  return [...byId.values()]
}

/** `turns` are what the Bot may quote, a run of short messages from one person being one; `loaded` is everything read so far, to find answered messages in. */
export async function buildConversationHistoryEntries(args: {
  turns: readonly BurstItem<MessageView>[]
  loaded: readonly MessageView[]
  participants: ConversationParticipants
  readPage: ReadHistoryPage
}): Promise<SharedConversationHistoryEntry[]> {
  const { turns, loaded, participants } = args
  const messagesById = new Map<string, MessageView>()
  const remember = (message: MessageView): void => {
    messagesById.set(message.clientId, message)
    if (message.serverId) {
      messagesById.set(message.serverId, message)
    }
  }
  loaded.forEach(remember)
  const oldest = loaded.find(({ serverSeq }) => serverSeq !== null)?.serverSeq ?? 0
  const answersOlderMessage = turns.some((turn) => {
    // A message that answers another never joins a run.
    const reference = turn.kind === 'message' ? replyReference(turn.message) : null
    return reference !== null && !messagesById.has(reference.messageId)
  })
  if (answersOlderMessage && oldest > 1) {
    const older = await args.readPage({ beforeSequence: oldest, limit: REPLY_TARGET_LOOKBACK })
    older?.messages.forEach(remember)
  }

  return turns.map((turn) => {
    const burst = turn.kind === 'burst' ? turn.burst : null
    const parts = turn.kind === 'burst' ? turn.burst.parts : [turn.message]
    const message = parts[0]!
    const sender = participants.senderOf(message)
    const addressedTo = addresseesOf(parts, participants)
    const inReplyTo = replyOf(message, messagesById, participants)
    return {
      sequence: burst ? burst.lastSeq : message.serverSeq,
      senderId: sender?.id ?? message.senderId,
      senderName: sender?.name ?? 'System',
      senderKind: sender?.kind ?? 'system',
      ...(sender ? { senderRole: sender.role } : {}),
      ...(addressedTo.length > 0 ? { addressedTo } : {}),
      ...(inReplyTo ? { inReplyTo } : {}),
      body: burst ? burst.text : historyMessageText(message),
      createdAt: message.createdAt,
      ...(burst ? { burst: burstHistoryMetadata(burst) } : {})
    }
  })
}
