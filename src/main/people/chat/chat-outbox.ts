// Durable per-conversation FIFO message outbox with jittered exponential backoff, 401 refresh
// via `WithSyncAuth`, terminal 4xx failure classification, and manual retry/discard.
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  MessageMentionView,
  MessageView
} from '../../../shared/conversations/chat-view'
import { ChatOutboxDelivery } from './chat-outbox-delivery'
export { chatRetryDelayMs, type ChatOutboxPorts } from './chat-outbox-delivery'

export class ChatOutbox extends ChatOutboxDelivery {
  private draining = false
  private drainAgain = false

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  async enqueue(args: {
    conversationId: ConversationId
    clientId: ClientMessageId
    body: string
    senderKind?: 'person' | 'bot'
    senderBotId?: BotId | null
    kind?: 'text' | 'bot_reply'
    mentions?: readonly MessageMentionView[]
    metadata?: Record<string, unknown>
  }): Promise<MessageView> {
    const createdAt = new Date(this.now()).toISOString()
    const view = await this.ports.store.enqueueOutboxMessage({
      conversationId: args.conversationId,
      clientId: args.clientId,
      body: args.body,
      createdAt,
      senderKind: args.senderKind,
      senderBotId: args.senderBotId,
      kind: args.kind,
      mentions: args.mentions,
      metadata: args.metadata
    })
    if (!this.stopped) {
      this.ports.onTouched([view.conversationId])
      this.drain()
    }
    return view
  }

  async retry(
    clientId: ClientMessageId,
    withoutBotIds?: readonly BotId[]
  ): Promise<MessageView | null> {
    const view = await this.ports.store.retryFailedMessage(clientId, withoutBotIds)
    if (view && !this.stopped) {
      this.ports.onTouched([view.conversationId])
      this.drain()
    }
    return view
  }

  async discard(clientId: ClientMessageId): Promise<boolean> {
    const convId = await this.ports.store.discardUnsentMessage(clientId)
    if (!convId) {
      return false
    }
    if (!this.stopped) {
      this.ports.onTouched([convId])
      this.drain()
    }
    return true
  }

  wake(options: { resetBackoff?: boolean } = {}): void {
    if (this.stopped) {
      return
    }
    if (options.resetBackoff) {
      void this.ports.store.resetOutboxBackoff().then(
        () => this.drain(),
        () => undefined
      )
      return
    }
    this.drain()
  }

  drain(): void {
    if (this.stopped) {
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.draining) {
      this.drainAgain = true
      return
    }
    this.draining = true
    void this.runDrainLoop()
  }

  private async runDrainLoop(): Promise<void> {
    try {
      do {
        this.drainAgain = false
        if (this.stopped) {
          return
        }
        const pendingGroups = await this.ports.store.listGroupCreateOutbox()
        if (this.stopped) {
          return
        }
        const now = this.now()
        let earliestNextAt = Number.POSITIVE_INFINITY

        for (const pending of pendingGroups) {
          if (this.inFlightGroupCreates.has(pending.convId)) {
            continue
          }
          if (pending.nextAt > now) {
            earliestNextAt = Math.min(earliestNextAt, pending.nextAt)
            continue
          }
          this.inFlightGroupCreates.add(pending.convId)
          void this.flushPendingGroupCreate(pending)
        }

        const heads = await this.ports.store.listOutboxHeads()
        if (this.stopped) {
          return
        }

        for (const head of heads) {
          if (
            this.inFlightConversations.has(head.convId) ||
            this.inFlightMessages.has(head.clientId)
          ) {
            continue
          }
          if (head.nextAt > now) {
            earliestNextAt = Math.min(earliestNextAt, head.nextAt)
            continue
          }
          this.inFlightConversations.add(head.convId)
          this.inFlightMessages.add(head.clientId)
          void this.sendHead(head)
        }

        if (!this.drainAgain && Number.isFinite(earliestNextAt)) {
          const waitMs = Math.max(0, earliestNextAt - this.now())
          this.timer = setTimeout(() => {
            this.timer = null
            this.drain()
          }, waitMs)
          this.timer.unref?.()
        }
      } while (this.drainAgain && !this.stopped)
    } catch {
      // Store closed during session teardown.
    } finally {
      this.draining = false
    }
  }
}
