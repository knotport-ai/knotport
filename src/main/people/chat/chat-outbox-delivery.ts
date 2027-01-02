import type { ClientMessageId, ConversationId } from '../../../shared/conversations/chat-view'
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
export abstract class ChatOutboxDelivery {
  protected readonly inFlightConversations = new Set<ConversationId>()
  /** A message can move to a newer chat during its send, where the chat alone would not hold it back. */
  protected readonly inFlightMessages = new Set<ClientMessageId>()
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

      const mentions: Mention[] = head.mentions.map((mention) =>
        mention.kind === 'person'
          ? {
              kind: 'person',
              account_id: mention.accountId,
              ...(mention.label ? { label: mention.label } : {})
            }
          : {
              kind: 'bot',
              bot_id: mention.botId,
              ...(mention.label ? { label: mention.label } : {})
            }
      )
      const mentionsBot = mentions.some((mention) => mention.kind === 'bot')
      // Keep one recovery budget across any authentication refresh of this send.
      const result = await this.ports.withAuth(async (auth) => {
        try {
          return await this.ports.client.sendMessage(auth, {
            conversationId: head.convId,
            clientMessageId: head.clientId,
            body: head.body,
            replyToMessageId: head.replyToMessageId,
            mentions,
            metadata: head.metadata,
            kind: head.kind,
            senderBotId: head.senderBotId,
            // Two bots mentioned together either discuss or say why not; they are never run one by one.
            ...(head.kind !== 'bot_reply' && !head.senderBotId
              ? { discussionMode: 'strict' as const }
              : {}),
            botHostRecovery: mentionsBot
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
        } catch (error) {
          // A rejected command signature is not an expired account session.
          if (
            mentionsBot &&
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
        const convId = await this.ports.store.recordOutboxRetry(
          head.clientId,
          head.attempts,
          nextAt,
          recovered ? RECOVERY_USED : 'signed_out'
        )
        this.touch(head, convId)
        return
      }

      if (result.value instanceof ChatRequestError) {
        throw result.value
      }
      this.ports.onReachable(true)
      const sent = await this.ports.store.acknowledgeSentMessage(result.value)
      this.touch(head, sent?.conversationId)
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
          const failed = await this.ports.store
            .markOutboxTerminalFailed(head.clientId, reason, error.failedBots, head.convId)
            .catch(() => null)
          this.touch(head, failed?.conversationId)
          return
        }
        const attempts = head.attempts + 1
        const delay = chatRetryDelayMs(attempts, error.retryAfterSeconds, this.random)
        const convId = await this.ports.store
          .recordOutboxRetry(
            head.clientId,
            attempts,
            this.now() + delay,
            recovered ? RECOVERY_USED : reason
          )
          .catch(() => null)
        this.touch(head, convId)
        return
      }

      this.ports.onReachable(false)
      const attempts = head.attempts + 1
      const delay = chatRetryDelayMs(attempts, null, this.random)
      const convId = await this.ports.store
        .recordOutboxRetry(
          head.clientId,
          attempts,
          this.now() + delay,
          recovered ? RECOVERY_USED : 'network_error'
        )
        .catch(() => null)
      this.touch(head, convId)
    } finally {
      this.inFlightConversations.delete(head.convId)
      this.inFlightMessages.delete(head.clientId)
      if (!this.stopped) {
        this.drain()
      }
    }
  }

  private touch(head: StoredOutboxRow, movedTo: ConversationId | null | undefined): void {
    if (!this.stopped) {
      this.ports.onTouched([movedTo ?? head.convId])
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
