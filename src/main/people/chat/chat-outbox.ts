// Durable per-conversation FIFO message outbox with jittered exponential backoff, 401 refresh
// via `WithSyncAuth`, terminal 4xx failure classification, and manual retry/discard.
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  MessageMentionView,
  MessageView
} from '../../../shared/conversations/chat-view'
import {
  isTerminalChatSendStatus,
  messageFailureReasonOf,
  type Mention
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import { traceChatSendFailure } from './chat-send-failure'
import { flushPendingGroupCreateRow } from './chat-outbox-group-create'
import type { ChatStoreSession } from './chat-store-ops'
import type { StoredGroupCreateOutboxRow, StoredOutboxRow } from './chat-store-schema'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'

const RECOVERY_USED = 'bot_host_recovery_used'
const RETRY_BASE_MS = 1_000
const RETRY_MAX_MS = 30_000
const MAX_RETRY_AFTER_MS = 10 * 60_000

export function chatRetryDelayMs(
  attempts: number,
  retryAfterSeconds: number | null,
  random: () => number
): number {
  const exp = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1))
  const jittered = Math.round(exp * (0.5 + random() * 0.5))
  const retryAfterMs =
    retryAfterSeconds !== null && retryAfterSeconds > 0
      ? Math.min(retryAfterSeconds * 1_000, MAX_RETRY_AFTER_MS)
      : 0
  return Math.max(retryAfterMs, jittered)
}

export type ChatOutboxPorts = {
  store: ChatStoreSession
  client: ChatSyncClient
  withAuth: WithSyncAuth
  onTouched: (conversationIds: ConversationId[]) => void
  onReachable: (reachable: boolean) => void
  now?: () => number
  random?: () => number
}

export class ChatOutbox {
  private readonly inFlightConversations = new Set<ConversationId>()
  private readonly inFlightGroupCreates = new Set<ConversationId>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private draining = false
  private drainAgain = false
  private stopped = false
  private readonly now: () => number
  private readonly random: () => number

  constructor(private readonly ports: ChatOutboxPorts) {
    this.now = ports.now ?? Date.now
    this.random = ports.random ?? Math.random
  }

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
      this.ports.onTouched([args.conversationId])
      this.drain()
    }
    return view
  }

  async retry(clientId: ClientMessageId): Promise<MessageView | null> {
    const view = await this.ports.store.retryFailedMessage(clientId)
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
          if (this.inFlightConversations.has(head.convId)) {
            continue
          }
          if (head.nextAt > now) {
            earliestNextAt = Math.min(earliestNextAt, head.nextAt)
            continue
          }
          this.inFlightConversations.add(head.convId)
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

  private async sendHead(head: StoredOutboxRow): Promise<void> {
    // Persist a spent recovery across network backoff. A manual retry starts a new attempt.
    let recovered = head.lastError === RECOVERY_USED
    try {
      if (this.stopped) {
        return
      }
      const markedConv = await this.ports.store.markOutboxSending(head.clientId)
      if (!markedConv || this.stopped) {
        return
      }
      this.ports.onTouched([head.convId])

      const wireMentions: Mention[] = head.mentions.map((m) =>
        m.kind === 'person'
          ? { kind: 'person', account_id: m.accountId, ...(m.label ? { label: m.label } : {}) }
          : { kind: 'bot', bot_id: m.botId, ...(m.label ? { label: m.label } : {}) }
      )
      const direct =
        wireMentions.some((m) => m.kind === 'bot') &&
        this.ports.store.getConversationView(head.convId)
      // Keep one recovery budget across any authentication refresh of this send.
      const result = await this.ports.withAuth((auth) =>
        this.ports.client
          .sendMessage(auth, {
            conversationId: head.convId,
            clientMessageId: head.clientId,
            body: head.body,
            mentions: wireMentions,
            metadata: head.metadata,
            kind: head.kind,
            senderBotId: head.senderBotId,
            direct: direct
              ? {
                  claimRecovery: () => {
                    const allowed = !recovered && !this.stopped
                    recovered = true
                    return allowed
                  },
                  isCurrent: () => !this.stopped
                }
              : undefined
          })
          .catch((error: unknown) => {
            // A rejected command signature is not an expired account session. Keep its
            // 401 out of WithSyncAuth's token refresh and replay path.
            if (
              direct &&
              error instanceof ChatRequestError &&
              error.statusCode === 401 &&
              messageFailureReasonOf(401, error.errorCode ?? null) === 'bot-signature-rejected'
            ) {
              return error
            }
            throw error
          })
      )
      if (this.stopped) {
        return
      }
      if (result.status === 'off') {
        const nextAt = this.now() + RETRY_MAX_MS
        await this.ports.store.recordOutboxRetry(
          head.clientId,
          head.attempts,
          nextAt,
          recovered ? RECOVERY_USED : 'signed_out'
        )
        if (!this.stopped) {
          this.ports.onTouched([head.convId])
        }
        return
      }

      if (result.value instanceof ChatRequestError) {
        throw result.value
      }
      this.ports.onReachable(true)
      await this.ports.store.acknowledgeSentMessage(result.value)
      if (!this.stopped) {
        this.ports.onTouched([head.convId])
      }
    } catch (error) {
      if (this.stopped) {
        return
      }
      traceChatSendFailure('outbox', error)
      if (error instanceof ChatRequestError) {
        this.ports.onReachable(true)
        const reason = messageFailureReasonOf(error.statusCode, error.errorCode ?? null)
        if (
          isTerminalChatSendStatus(error.statusCode) ||
          (error.statusCode === 401 && reason === 'bot-signature-rejected')
        ) {
          await this.ports.store.markOutboxTerminalFailed(head.clientId, reason).catch(() => null)
          if (!this.stopped) {
            this.ports.onTouched([head.convId])
          }
          return
        }
        const attempts = head.attempts + 1
        const delay = chatRetryDelayMs(attempts, error.retryAfterSeconds, this.random)
        await this.ports.store
          .recordOutboxRetry(
            head.clientId,
            attempts,
            this.now() + delay,
            recovered ? RECOVERY_USED : reason
          )
          .catch(() => null)
        if (!this.stopped) {
          this.ports.onTouched([head.convId])
        }
        return
      }

      this.ports.onReachable(false)
      const attempts = head.attempts + 1
      const delay = chatRetryDelayMs(attempts, null, this.random)
      await this.ports.store
        .recordOutboxRetry(
          head.clientId,
          attempts,
          this.now() + delay,
          recovered ? RECOVERY_USED : 'network_error'
        )
        .catch(() => null)
      if (!this.stopped) {
        this.ports.onTouched([head.convId])
      }
    } finally {
      this.inFlightConversations.delete(head.convId)
      if (!this.stopped) {
        this.drain()
      }
    }
  }

  private async flushPendingGroupCreate(pending: StoredGroupCreateOutboxRow): Promise<void> {
    try {
      await flushPendingGroupCreateRow(
        pending,
        this.ports,
        this.now,
        this.random,
        chatRetryDelayMs,
        () => this.stopped
      )
    } finally {
      this.inFlightGroupCreates.delete(pending.convId)
      if (!this.stopped) {
        this.drain()
      }
    }
  }
}
