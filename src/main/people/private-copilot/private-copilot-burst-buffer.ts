// Per-conversation short-window burst coalescing buffer for Your Copilot.
// Combines rapid sequential messages into one evaluation and clears immediately on fence events.
import type { ConversationId, MessageView } from '../../../shared/conversations/chat-view'
import { canonicalSourceMessageKey } from '../../../shared/conversations/private-copilot'

export const DEFAULT_BURST_DEBOUNCE_MS = 2_000
const MAX_BURST_MESSAGES = 6

type PendingBurst = {
  messages: MessageView[]
  keys: Set<string>
  timer: ReturnType<typeof setTimeout> | null
}

export class PrivateCopilotBurstBuffer {
  private readonly pending = new Map<string, PendingBurst>()

  constructor(
    private readonly debounceMs: number,
    private readonly onFlush: (conversationId: ConversationId, messages: readonly MessageView[]) => void
  ) {}

  enqueue(conversationId: ConversationId, message: MessageView): void {
    const key = canonicalSourceMessageKey(message)
    if (this.debounceMs <= 0) {
      this.onFlush(conversationId, [message])
      return
    }
    let bucket = this.pending.get(conversationId)
    if (!bucket) {
      bucket = { messages: [], keys: new Set(), timer: null }
      this.pending.set(conversationId, bucket)
    }
    if (!bucket.keys.has(key)) {
      bucket.keys.add(key)
      bucket.messages.push(message)
      if (bucket.messages.length > MAX_BURST_MESSAGES) {
        bucket.messages.shift()
      }
    }
    if (bucket.timer) {
      clearTimeout(bucket.timer)
    }
    bucket.timer = setTimeout(() => {
      const current = this.pending.get(conversationId)
      if (!current) {
        return
      }
      this.pending.delete(conversationId)
      this.onFlush(conversationId, current.messages)
    }, this.debounceMs)
    bucket.timer.unref?.()
  }

  clearConversation(conversationId: ConversationId): void {
    const bucket = this.pending.get(conversationId)
    if (!bucket) {
      return
    }
    if (bucket.timer) {
      clearTimeout(bucket.timer)
    }
    this.pending.delete(conversationId)
  }

  clearAll(): void {
    for (const bucket of this.pending.values()) {
      if (bucket.timer) {
        clearTimeout(bucket.timer)
      }
    }
    this.pending.clear()
  }

  pendingCount(conversationId?: ConversationId): number {
    if (conversationId) {
      return this.pending.get(conversationId)?.messages.length ?? 0
    }
    let total = 0
    for (const bucket of this.pending.values()) {
      total += bucket.messages.length
    }
    return total
  }
}
