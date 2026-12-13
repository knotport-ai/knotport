// Coalesced, monotonic `delivered` and `read` cursor acknowledgements to `/v2/chat/conversations/:id/*`.
// Remember: `read` also delivers on the server (`new_delivered = max(delivered, seq)`), so when a
// read watermark covers the delivery watermark we send one `/read` request instead of two.
import { randomUUID } from 'node:crypto'
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { WithSyncAuth } from '../people-service'
import { chatRetryDelayMs } from './chat-outbox'
import type { ChatStoreSession } from './chat-store-ops'
import type { ChatSyncClient } from './chat-sync-client'

export class ChatReceiptFlusher {
  private readonly inFlight = new Set<ConversationId>()
  private readonly reflushOnFinish = new Set<ConversationId>()
  private readonly opIds = new Map<string, string>()
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private flushing = false
  private flushAgain = false
  private stopped = false

  constructor(
    private readonly ports: {
      store: ChatStoreSession
      client: ChatSyncClient
      withAuth: WithSyncAuth
      onTouched: (conversationIds: ConversationId[]) => void
      random?: () => number
    }
  ) {}

  stop(): void {
    this.stopped = true
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    this.opIds.clear()
    this.reflushOnFinish.clear()
  }

  flush(): void {
    if (this.stopped) {
      return
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    if (this.flushing) {
      this.flushAgain = true
      return
    }
    this.flushing = true
    void this.runFlushLoop()
  }

  private async runFlushLoop(): Promise<void> {
    try {
      do {
        this.flushAgain = false
        if (this.stopped) {
          return
        }
        const list = await this.ports.store.listPendingCursorAcks()
        if (this.stopped) {
          return
        }
        for (const pending of list) {
          if (this.inFlight.has(pending.conversationId)) {
            this.reflushOnFinish.add(pending.conversationId)
            continue
          }
          this.inFlight.add(pending.conversationId)
          void this.flushConversation(pending.conversationId)
        }
      } while (this.flushAgain && !this.stopped)
    } catch {
      // Store closed during session teardown.
    } finally {
      this.flushing = false
    }
  }

  private operationIdFor(key: string): string {
    let existing = this.opIds.get(key)
    if (!existing) {
      existing = randomUUID()
      this.opIds.set(key, existing)
    }
    return existing
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer) {
      return
    }
    this.failures += 1
    const delay = chatRetryDelayMs(this.failures, null, this.ports.random ?? Math.random)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.flush()
    }, delay)
    this.retryTimer.unref?.()
  }

  private async flushConversation(conversationId: ConversationId): Promise<void> {
    try {
      while (!this.stopped) {
        const list = await this.ports.store.listPendingCursorAcks()
        const pending = list.find((item) => item.conversationId === conversationId)
        if (!pending) {
          return
        }
        const needRead = pending.targetReadSeq > pending.ackedReadSeq
        const needDelivered = pending.targetDeliveredSeq > pending.ackedDeliveredSeq

        if (needRead && (!needDelivered || pending.targetReadSeq >= pending.targetDeliveredSeq)) {
          const opKey = `read:${conversationId}:${pending.targetReadSeq}`
          const clientOperationId = this.operationIdFor(opKey)
          const res = await this.ports.withAuth((auth) =>
            this.ports.client.markRead(auth, {
              conversationId,
              clientOperationId,
              sequence: pending.targetReadSeq
            })
          )
          if (this.stopped || res.status === 'off') {
            return
          }
          this.failures = 0
          this.opIds.delete(opKey)
          if (await this.ports.store.applyAckedCursor(res.value)) {
            if (!this.stopped) {
              this.ports.onTouched([conversationId])
            }
          }
          continue
        }

        if (needDelivered) {
          const opKey = `delivered:${conversationId}:${pending.targetDeliveredSeq}`
          const clientOperationId = this.operationIdFor(opKey)
          const res = await this.ports.withAuth((auth) =>
            this.ports.client.markDelivered(auth, {
              conversationId,
              clientOperationId,
              sequence: pending.targetDeliveredSeq
            })
          )
          if (this.stopped || res.status === 'off') {
            return
          }
          this.failures = 0
          this.opIds.delete(opKey)
          if (await this.ports.store.applyAckedCursor(res.value)) {
            if (!this.stopped) {
              this.ports.onTouched([conversationId])
            }
          }
          continue
        }

        return
      }
    } catch {
      this.scheduleRetry()
    } finally {
      this.inFlight.delete(conversationId)
      if (this.reflushOnFinish.delete(conversationId) && !this.stopped) {
        this.flush()
      }
    }
  }
}
