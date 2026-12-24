// HTTP client for `/v2/chat/*` direct and unified group messaging routes (`docs/api-phase3.md`, `docs/api-phase4.md`).
// Extends `KnotportCloudRequestError` so `runWithFreshKnotportCloudSession` handles 401 token
// refresh and `account_deleted` sign-out uniformly with `/v1/cloud/*`.
import type { AccountId } from '../../../shared/conversations/people'
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import * as wire from '../../../shared/conversations/chat-wire'
import { ChatRequestError, buildQuery, readJson } from './chat-http-request'
import type { WireOwnerCommandSignature } from '../../security/owner-command-crypto'
import type { SyncAuth } from '../people-sync-client'
import {
  createAutoOwnerCommandSigner,
  type AttachedAutoSignature,
  type AutoOwnerCommandSignerOptions
} from './chat-owner-command-signing'
import { traceChatSendFailure } from './chat-send-failure'
import { chatSyncAgentRunRoutes } from './chat-sync-agent-run-routes'
import { chatSyncDelegationRoutes } from './chat-sync-delegation-routes'
import { discussionRetrySignatures, type RetryDiscussionArgs } from './chat-discussion-retry'
import { chatSyncMessageRoutes } from './chat-sync-message-routes'
import { chatSyncPreferenceRoutes } from './chat-sync-preference-routes'
import { chatSyncGroupRoutes } from './chat-sync-group-routes'

export { ChatRequestError }

const REQUEST_TIMEOUT_MS = 15_000
const enc = encodeURIComponent

export type ChatSyncClientOptions = AutoOwnerCommandSignerOptions & {
  prepareBotHostRecovery?: (ids: readonly BotId[]) => (() => Promise<boolean>) | undefined
}

export type ChatSyncClient = ReturnType<typeof chatSyncClient>

export function chatSyncClient(
  fetchImpl: typeof globalThis.fetch,
  options?: ChatSyncClientOptions
) {
  const autoSigner = createAutoOwnerCommandSigner(options)
  const asChatRequestError = (error: unknown): ChatRequestError | null =>
    error instanceof ChatRequestError ? error : null

  async function call(
    auth: SyncAuth,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<unknown> {
    const authorization = `Bearer ${auth.accessToken}`
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const response = await fetchImpl(`${auth.baseUrl}${path}`, {
      method,
      ...(body === undefined
        ? { headers: { authorization } }
        : {
            headers: { authorization, 'content-type': 'application/json' },
            body: JSON.stringify(body)
          }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (!response.ok) {
      const parsed = wire.parseChatServiceError(await readJson(response))
      throw new ChatRequestError(
        response.status,
        parsed.code ?? undefined,
        parsed.message,
        parsed.bootstrapRequired,
        parsed.retryAfterSeconds ??
          ((s) => (Number.isInteger(s) && s > 0 ? s : null))(
            Number(response.headers.get('retry-after'))
          ),
        parsed.failureCode,
        parsed.failedBots,
        parsed.discussionReason
      )
    }
    return readJson(response)
  }

  return {
    ...chatSyncMessageRoutes(call),
    ...chatSyncGroupRoutes(call),
    ...chatSyncPreferenceRoutes(call),
    ...chatSyncAgentRunRoutes(call),
    ...chatSyncDelegationRoutes(call),

    createDelegation: async (
      auth: SyncAuth,
      args: Parameters<ReturnType<typeof chatSyncDelegationRoutes>['createDelegation']>[1] & {
        ownerCommandSignature?: WireOwnerCommandSignature | null
      }
    ): Promise<wire.CreateDelegationResponse> => {
      const body: Record<string, unknown> = { ...wire.createDelegationBody(args) }
      let autoSigned: AttachedAutoSignature | null = null
      if (args.ownerCommandSignature) {
        body.owner_command_signature = args.ownerCommandSignature
      } else if (args.to.kind === 'bot' && args.from?.kind !== 'bot') {
        autoSigned = await autoSigner.signForBot(
          auth,
          args.conversationId,
          args.to.bot_id,
          args.details?.trim() ? `${args.subject}\n${args.details}` : args.subject
        )
        if (autoSigned) {
          body.owner_command_signature = autoSigned.wire
        }
      }
      const path = `/v2/chat/conversations/${enc(args.conversationId)}/delegations`
      return wire.parseCreateDelegationResponse(
        await autoSigner.runWithFallback({
          body,
          autoSigned,
          asRequestError: asChatRequestError,
          send: (payload) => call(auth, 'POST', path, payload)
        })
      )
    },

    /** Asks again for the discussion a sent message did not start, signed as the message was. */
    retryDiscussion: async (auth: SyncAuth, args: RetryDiscussionArgs) =>
      chatSyncDelegationRoutes(call).retryDiscussion(
        auth,
        args,
        await discussionRetrySignatures(args.botIds, (botId) =>
          (options?.requireSignatureForBot?.(botId) ?? true)
            ? autoSigner.signForBot(auth, args.conversationId, botId, args.body)
            : null
        )
      ),

    openDirectConversation: async (
      auth: SyncAuth,
      args: { clientOperationId: string; peerAccountId: AccountId }
    ): Promise<wire.ConversationSnapshot> =>
      wire.parseConversationResponse(
        await call(
          auth,
          'POST',
          '/v2/chat/conversations',
          wire.openDirectConversationBody(args.clientOperationId, args.peerAccountId)
        )
      ),

    listConversations: async (auth: SyncAuth): Promise<wire.ChatBootstrapResponse> =>
      wire.parseBootstrapResponse(await call(auth, 'GET', '/v2/chat/conversations')),

    sendMessage: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientMessageId: ClientMessageId
        body: string
        replyToMessageId?: ServerMessageId | null
        mentions?: readonly wire.Mention[]
        metadata?: Record<string, unknown>
        kind?: 'text' | 'bot_reply'
        senderBotId?: BotId | null
        runId?: string | null
        leaseToken?: string | null
        targetBotId?: BotId | null
        botHostRecovery?: { claimRecovery: () => boolean; isCurrent: () => boolean }
        discussionMode?: 'strict'
        ownerCommandSignature?: WireOwnerCommandSignature | null
      }
    ): Promise<wire.MessageSnapshot> => {
      const body: Record<string, unknown> = wire.sendMessageBody(
        args.clientMessageId,
        args.body,
        args.replyToMessageId ?? null,
        args
      )
      const mentioned = [
        ...new Set((args.mentions ?? []).flatMap((m) => (m.kind === 'bot' ? [m.bot_id] : [])))
      ]
      let autoSigned: AttachedAutoSignature | null = null
      if (args.ownerCommandSignature) {
        body.owner_command_signature = args.ownerCommandSignature
      } else if (args.kind !== 'bot_reply' && !args.senderBotId) {
        const bots = args.targetBotId ? [...new Set([args.targetBotId, ...mentioned])] : mentioned
        const sigs = (
          await Promise.all(
            bots
              .filter((botId) => options?.requireSignatureForBot?.(botId) ?? true)
              .map(async (botId) => {
                const signed = await autoSigner.signForBot(
                  auth,
                  args.conversationId,
                  botId,
                  args.body
                )
                if (!signed && options?.requireSignatureForBot) {
                  throw new ChatRequestError(
                    403,
                    'OWNER_COMMAND_SIGNATURE_REQUIRED',
                    null,
                    false,
                    null
                  )
                }
                return [botId, signed] as const
              })
          )
        ).filter((entry): entry is readonly [BotId, AttachedAutoSignature] => entry[1] !== null)
        if (sigs[0]) {
          autoSigned = sigs[0][1]
          body.owner_command_signature = sigs[0][1].wire
        }
        if (sigs.length > 1) {
          body.owner_command_signatures = Object.fromEntries(
            sigs.map(([botId, entry]) => [botId, entry.wire])
          )
        }
      }
      const path = `/v2/chat/conversations/${enc(args.conversationId)}/messages`
      if (args.botHostRecovery && args.kind !== 'bot_reply' && !args.senderBotId) {
        const recover = mentioned.length ? options?.prepareBotHostRecovery?.(mentioned) : undefined
        const post = () => call(auth, 'POST', path, body)
        try {
          return wire.parseSendMessageResponse(await post())
        } catch (error) {
          if (
            !(error instanceof ChatRequestError) ||
            error.statusCode !== 403 ||
            error.errorCode !== 'BOT_HOST_UNAVAILABLE' ||
            !recover ||
            !args.botHostRecovery.claimRecovery()
          ) {
            throw error
          }
          traceChatSendFailure('host-recovery', error)
          if (!(await recover().catch(() => false)) || !args.botHostRecovery.isCurrent()) {
            throw error
          }
          // Reuse the original signed body, including its message ID. Keep the mention and owner command intact.
          return wire.parseSendMessageResponse(await post())
        }
      }
      if (options?.requireSignatureForBot) {
        return wire.parseSendMessageResponse(await call(auth, 'POST', path, body))
      }
      return wire.parseSendMessageResponse(
        await autoSigner.runWithFallback({
          body,
          autoSigned,
          asRequestError: asChatRequestError,
          send: (payload) => call(auth, 'POST', path, payload)
        })
      )
    },

    listMessages: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; beforeSequence?: number | null; limit?: number }
    ): Promise<wire.ChatHistoryResponse> =>
      wire.parseHistoryResponse(
        await call(
          auth,
          'GET',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages${buildQuery({ before_sequence: args.beforeSequence, limit: args.limit })}`
        )
      ),

    markDelivered: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; clientOperationId: string; sequence: number }
    ): Promise<wire.ConversationCursorSnapshot> =>
      wire.parseCursorResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/delivered`,
          wire.advanceCursorBody(args.clientOperationId, args.sequence)
        )
      ),

    markRead: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; clientOperationId: string; sequence: number }
    ): Promise<wire.ConversationCursorSnapshot> =>
      wire.parseCursorResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/read`,
          wire.advanceCursorBody(args.clientOperationId, args.sequence)
        )
      ),

    sync: async (
      auth: SyncAuth,
      args: { cursor?: string | null; limit?: number } = {}
    ): Promise<wire.ChatSyncBatchResponse> =>
      wire.parseSyncResponse(
        await call(
          auth,
          'GET',
          `/v2/chat/sync${buildQuery({ cursor: args.cursor, limit: args.limit })}`
        )
      ),

    issueRealtimeTicket: async (auth: SyncAuth): Promise<wire.RealtimeTicketResponse> =>
      wire.parseRealtimeTicketResponse(await call(auth, 'POST', '/v2/chat/realtime/ticket'))
  }
}
