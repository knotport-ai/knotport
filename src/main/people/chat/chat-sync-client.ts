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
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-client'
import { cancelUnreadResponseBody } from '../../lib/unread-response-body'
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
import { chatSyncGroupRoutes } from './chat-sync-group-routes'

export class ChatRequestError extends KnotportCloudRequestError {
  constructor(
    statusCode: number,
    errorCode: string | undefined,
    public readonly serverMessage: string | null,
    public readonly bootstrapRequired: boolean,
    public readonly retryAfterSeconds: number | null
  ) {
    super(statusCode, errorCode)
    this.name = 'ChatRequestError'
    if (serverMessage) {
      this.message = serverMessage
    }
  }
}

const REQUEST_TIMEOUT_MS = 15_000
const enc = encodeURIComponent

const buildQuery = (entries: Record<string, string | number | null | undefined>): string => {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && v !== '') {
      params.set(k, String(v))
    }
  }
  return params.size > 0 ? `?${params.toString()}` : ''
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}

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
    body?: unknown
  ): Promise<unknown> {
    const authorization = `Bearer ${auth.accessToken}`
    const response = await fetchImpl(`${auth.baseUrl}${path}`, {
      method,
      ...(body === undefined
        ? { headers: { authorization } }
        : {
            headers: { authorization, 'content-type': 'application/json' },
            body: JSON.stringify(body)
          }),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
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
          )
      )
    }
    return readJson(response)
  }

  return {
    ...chatSyncGroupRoutes(call),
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
        autoSigned = autoSigner.signForBot(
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
        direct?: { claimRecovery: () => boolean; isCurrent: () => boolean }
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
        const sigs = bots
          .filter((botId) => options?.requireSignatureForBot?.(botId) ?? true)
          .map((botId) => {
            const signed = autoSigner.signForBot(auth, args.conversationId, botId, args.body)
            if (!signed && options?.requireSignatureForBot) {
              throw new ChatRequestError(403, 'OWNER_COMMAND_SIGNATURE_REQUIRED', null, false, null)
            }
            return [botId, signed] as const
          })
          .filter((entry): entry is readonly [BotId, AttachedAutoSignature] => entry[1] !== null)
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
      if (args.direct && args.kind !== 'bot_reply' && !args.senderBotId) {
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
            !args.direct.claimRecovery()
          ) {
            throw error
          }
          traceChatSendFailure('host-recovery', error)
          if (!(await recover().catch(() => false)) || !args.direct.isCurrent()) {
            throw error
          }
          // Reuse the original signed body, including its message ID. Never downgrade a DM.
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

    listReaders: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; messageId: ServerMessageId; limit?: number }
    ): Promise<wire.MessageReadersResponse> => {
      const query = args.limit !== undefined ? `?limit=${enc(String(args.limit))}` : ''
      return wire.parseMessageReadersResponse(
        await call(
          auth,
          'GET',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}/readers${query}`
        )
      )
    },

    deleteMessage: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; messageId: ServerMessageId }
    ): Promise<wire.MessageSnapshot> =>
      wire.parseSendMessageResponse(
        await call(
          auth,
          'DELETE',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}`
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
