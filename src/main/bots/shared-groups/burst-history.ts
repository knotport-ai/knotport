// Finds the messages a Bot's request belongs with: those of its thread, and its run of short messages.
import type { MessageView } from '../../../shared/conversations/chat-view'
import { extractMessageThreadId } from '../../../shared/conversations/message-thread'
import { projectBurstGroups, type BurstGroup } from '../../../shared/conversations/burst-group'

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
