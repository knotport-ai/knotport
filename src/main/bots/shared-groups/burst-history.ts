// Turns a Bot reads: consecutive short messages from one person take one slot of its history.
import type { MessageView } from '../../../shared/conversations/chat-view'
import { extractMessageThreadId } from '../../../shared/conversations/message-thread'
import {
  burstHistoryMetadata,
  projectBurstGroups,
  type BurstGroup,
  type BurstItem
} from '../../../shared/conversations/burst-group'
import { historyMessageText } from './conversation-history-text'
import type { SharedConversationHistoryEntry } from './shared-group-bot-turn-prompt'

function senderFields(
  message: MessageView
): Pick<SharedConversationHistoryEntry, 'senderId' | 'senderName' | 'senderKind'> {
  return {
    senderId: message.senderId,
    senderName: message.senderKind === 'bot' ? (message.senderBotId ?? 'Bot') : message.senderId,
    senderKind:
      message.senderKind === 'bot' ? 'bot' : message.senderKind === 'system' ? 'system' : 'person'
  }
}

function toHistoryEntry(item: BurstItem<MessageView>): SharedConversationHistoryEntry {
  if (item.kind === 'message') {
    return {
      sequence: item.message.serverSeq,
      ...senderFields(item.message),
      body: historyMessageText(item.message),
      createdAt: item.message.createdAt
    }
  }
  const { burst } = item
  return {
    sequence: burst.lastSeq,
    ...senderFields(burst.parts[0]!),
    body: burst.text,
    createdAt: burst.startedAt,
    burst: burstHistoryMetadata(burst)
  }
}

/** The newest `limit` turns, oldest first. Messages must be oldest first and already scoped. */
export function readHistoryTurns(
  messages: readonly MessageView[],
  limit: number
): SharedConversationHistoryEntry[] {
  return projectBurstGroups(messages).slice(-limit).map(toHistoryEntry)
}

/** Messages of the same thread as `thread`, or of the main chat when it is null. */
export function messagesInThread(
  messages: readonly MessageView[],
  thread: { id: string; anchorMessageId?: string | null } | null
): MessageView[] {
  const anchorId = thread?.anchorMessageId ?? null
  return messages.filter((message) => {
    const threadId = extractMessageThreadId(message.metadata)
    return thread
      ? threadId === thread.id ||
          (anchorId !== null && (message.clientId === anchorId || message.serverId === anchorId))
      : threadId === null
  })
}

/** The group `trigger` belongs to, or null when the message stands alone. */
export function burstAround(
  messages: readonly MessageView[],
  trigger: MessageView
): BurstGroup<MessageView> | null {
  for (const item of projectBurstGroups(messages)) {
    if (item.kind === 'burst' && item.burst.parts.some((m) => m.clientId === trigger.clientId)) {
      return item.burst
    }
  }
  return null
}
