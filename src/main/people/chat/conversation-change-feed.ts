// Tells main-process readers that a conversation's stored messages may have changed.
import type { ConversationId } from '../../../shared/conversations/chat-view'

type Listener = (conversationId: ConversationId) => void

export class ConversationChangeFeed {
  private readonly listeners = new Set<Listener>()

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(conversationIds: readonly ConversationId[]): void {
    for (const conversationId of conversationIds) {
      this.listeners.forEach((listener) => listener(conversationId))
    }
  }
}
