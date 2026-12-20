import type { ConversationId, MessageMentionView } from '../../../shared/conversations/chat-view'
import {
  isTerminalChatSendStatus,
  messageFailureReasonOf,
  type Mention
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import { traceChatSendFailure } from './chat-send-failure'
import { flushPendingGroupCreateRow } from './chat-outbox-group-create'
import {
  sendWithLocalOwnerFallback,
  type LocalOwnerMentionPorts
} from './chat-outbox-owner-mention'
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
  localOwnerMentions?: LocalOwnerMentionPorts
  now?: () => number
  random?: () => number
}
export abstract class ChatOutboxDelivery {
  protected readonly inFlightConversations = new Set<ConversationId>()
  protected readonly inFlightGroupCreates = new Set<ConversationId>()
  protected timer: ReturnType<typeof setTimeout> | null = null
  protected stopped = false
  protected readonly now: () => number
  private readonly random: () => number

  constructor(protected readonly ports: ChatOutboxPorts) {
    this.now = ports.now ?? Date.now
    this.random = ports.random ?? Math.random
  }

  protected async sendHead(head: StoredOutboxRow): Promise<void> {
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

      const direct =
        head.mentions.some((m) => m.kind === 'bot') &&
        this.ports.store.getConversationView(head.convId)
      // Keep one recovery budget across any authentication refresh of this send.
      const result = await this.ports.withAuth(async (auth) => {
        const post = (selected: readonly MessageMentionView[]) => {
          const wireMentions: Mention[] = selected.map((m) =>
            m.kind === 'person'
              ? { kind: 'person', account_id: m.accountId, ...(m.label ? { label: m.label } : {}) }
              : { kind: 'bot', bot_id: m.botId, ...(m.label ? { label: m.label } : {}) }
          )
          return this.ports.client.sendMessage(auth, {
            conversationId: head.convId,
            clientMessageId: head.clientId,
            body: head.body,
            mentions: wireMentions,
            metadata: head.metadata,
            kind: head.kind,
            senderBotId: head.senderBotId,
            direct:
              direct && wireMentions.some((m) => m.kind === 'bot')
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
        }
        try {
          return await sendWithLocalOwnerFallback({
            head,
            store: this.ports.store,
            owner: this.ports.localOwnerMentions,
            isCurrent: () => !this.stopped,
            post
          })
        } catch (error) {
          // A rejected command signature is not an expired account session.
          if (
            direct &&
            error instanceof ChatRequestError &&
            error.statusCode === 401 &&
            messageFailureReasonOf(401, error.errorCode ?? null) === 'bot-signature-rejected'
          ) {
            return error
          }
          throw error
        }
      })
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
      if (result.value) {
        await this.ports.store.acknowledgeSentMessage(result.value)
      }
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

  protected async flushPendingGroupCreate(pending: StoredGroupCreateOutboxRow): Promise<void> {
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
  abstract drain(): void
}
