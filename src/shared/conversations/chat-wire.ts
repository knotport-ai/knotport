// Wire schemas and parsers for `/v2/chat/*` HTTP routes, sync events, error envelopes, and realtime
// WebSocket frames (`docs/api-phase3.md`). Every wire field uses `snake_case`.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema, type AccountId } from './people'
import {
  BotIdSchema,
  ConversationIdSchema,
  UuidStringSchema,
  type BotId,
  type ClientMessageId
} from './chat-view'
import { DiscussionTriggerWire } from './discussion-trigger'
import { BotMemberSnapshotWire, type BotMemberSnapshot, type Mention } from './group-wire'
import {
  CHAT_ACCOUNT_DELETED_CLOSE_CODE,
  CHAT_MAX_BODY_BYTES,
  CHAT_PROTOCOL_VERSION,
  ConversationCursorWire,
  ConversationPreferencesWire,
  ConversationSnapshotWire,
  MemberSnapshotWire,
  MessageSnapshotWire,
  SyncEventWire,
  type ConversationCursorSnapshot,
  type ConversationPreferencesSnapshot,
  type ConversationSnapshot,
  type MemberSnapshot,
  type MessageSnapshot,
  type SyncEventSnapshot
} from './chat-core-wire'

export {
  CHAT_ACCOUNT_DELETED_CLOSE_CODE,
  CHAT_MAX_BODY_BYTES,
  CHAT_PROTOCOL_VERSION,
  ConversationCursorWire,
  ConversationPreferencesWire,
  ConversationSnapshotWire,
  MemberSnapshotWire,
  MessageSnapshotWire,
  SyncEventWire,
  type ConversationCursorSnapshot,
  type ConversationPreferencesSnapshot,
  type ConversationSnapshot,
  type MemberSnapshot,
  type MessageSnapshot,
  type SyncEventSnapshot
}

export {
  chatErrorOf,
  isBootstrapRequiredError,
  isTerminalChatSendStatus,
  messageFailureReasonOf,
  parseChatServiceError,
  type ParsedChatServiceError
} from './chat-error-wire'

export {
  parseSyncEventPayload,
  parseSyncEventPayloadTolerant,
  type ParsedChatSyncEvent
} from './chat-sync-event-wire'

export * from './group-wire'
export * from './group-wire-requests'
export * from './agent-run-wire'
export * from './delegation-state'
export * from './delegation-wire'

const RemoveGroupMemberResponseWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    membership_state: z.enum(['left', 'removed']),
    removed_bot_ids: z.array(BotIdSchema).default([]),
    conversation: ConversationSnapshotWire.nullable().optional().default(null)
  })
)
export type RemoveGroupMemberResponse = z.infer<typeof RemoveGroupMemberResponseWire>

const ImportGroupHistoryResponseWire = lazyZodSchema(() =>
  z.object({
    conversation: ConversationSnapshotWire,
    imported_count: z.number().int().min(0),
    duplicate_count: z.number().int().min(0),
    latest_message_sequence: z.number().int().min(0),
    finalized: z.boolean(),
    history_import_completed_at: z.string().nullable()
  })
)
export type ImportGroupHistoryResponse = z.infer<typeof ImportGroupHistoryResponseWire>

const GroupBotMutationResponseWire = lazyZodSchema(() =>
  z.object({
    bot_member: BotMemberSnapshotWire,
    conversation: ConversationSnapshotWire
  })
)
export type GroupBotMutationResponse = {
  bot_member: BotMemberSnapshot
  conversation: ConversationSnapshot
}

const ConversationPreferencesResponseWire = lazyZodSchema(() =>
  z.object({ preferences: ConversationPreferencesWire })
)
const OpenConversationResponseWire = lazyZodSchema(() =>
  z.object({ conversation: ConversationSnapshotWire })
)

const BootstrapResponseWire = lazyZodSchema(() =>
  z.object({
    protocol_version: z.literal(CHAT_PROTOCOL_VERSION),
    conversations: z.array(ConversationSnapshotWire),
    latest_messages: z.array(MessageSnapshotWire),
    next_cursor: z.string().min(1),
    last_stream_seq: z.number().int().min(0),
    server_time: z.string()
  })
)
export type ChatBootstrapResponse = z.infer<typeof BootstrapResponseWire>

const SendMessageResponseWire = lazyZodSchema(() =>
  z.object({
    message: MessageSnapshotWire,
    discussion_trigger: DiscussionTriggerWire.nullish().catch(null)
  })
)

const HistoryResponseWire = lazyZodSchema(() =>
  z.object({
    messages: z.array(MessageSnapshotWire),
    next_before_sequence: z.number().int().min(1).nullable(),
    has_more: z.boolean()
  })
)
export type ChatHistoryResponse = z.infer<typeof HistoryResponseWire>

const AdvanceCursorResponseWire = lazyZodSchema(() => z.object({ cursor: ConversationCursorWire }))

const MessageReadersResponseWire = lazyZodSchema(() =>
  z.object({
    total: z.number().int().min(0),
    readers: z.array(z.object({ account_id: AccountIdSchema, read_at: z.string().nullable() }))
  })
)
export type MessageReadersResponse = z.infer<typeof MessageReadersResponseWire>

const SyncBatchResponseWire = lazyZodSchema(() =>
  z.object({
    protocol_version: z.literal(CHAT_PROTOCOL_VERSION),
    events: z.array(SyncEventWire),
    next_cursor: z.string().min(1),
    last_stream_seq: z.number().int().min(0),
    has_more: z.boolean(),
    server_time: z.string()
  })
)
export type ChatSyncBatchResponse = z.infer<typeof SyncBatchResponseWire>

const RealtimeTicketResponseWire = lazyZodSchema(() =>
  z.object({
    ticket: z.string().min(1),
    device_id: z.string().min(1),
    expires_at: z.string()
  })
)
export type RealtimeTicketResponse = z.infer<typeof RealtimeTicketResponseWire>

export const RealtimeServerFrameWire = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('hello'),
      connection_id: UuidStringSchema,
      protocol_version: z.literal(CHAT_PROTOCOL_VERSION),
      heartbeat_interval_ms: z.number().int().positive(),
      max_frame_bytes: z.number().int().positive()
    }),
    z.object({
      type: z.literal('event'),
      stream_seq: z.number().int().min(1),
      cursor: z.string().min(1),
      event: SyncEventWire
    }),
    z.object({
      type: z.literal('heartbeat_ack'),
      server_time: z.string()
    }),
    z.object({
      type: z.literal('error'),
      code: z.string().min(1)
    }),
    z.object({
      type: z.literal('resync_required'),
      reason: z.string().min(1)
    })
  ])
)
export type RealtimeServerFrame = z.infer<typeof RealtimeServerFrameWire>

export function openDirectConversationBody(
  clientOperationId: string,
  peerAccountId: AccountId
): { client_operation_id: string; kind: 'direct'; peer_account_id: string } {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    kind: 'direct',
    peer_account_id: peerAccountId
  }
}

export function sendMessageBody(
  clientMessageId: ClientMessageId,
  body: string,
  replyToMessageId: string | null = null,
  options?: {
    mentions?: readonly Mention[]
    metadata?: Record<string, unknown>
    kind?: 'text' | 'bot_reply'
    senderBotId?: BotId | null
    runId?: string | null
    leaseToken?: string | null
    discussionMode?: 'strict'
  }
): Record<string, unknown> {
  return {
    client_message_id: clientMessageId,
    body,
    body_format: 'plain',
    kind: options?.kind ?? 'text',
    reply_to_message_id: replyToMessageId,
    ...(options?.discussionMode ? { discussion_mode: options.discussionMode } : {}),
    ...(options?.senderBotId ? { sender_bot_id: options.senderBotId } : {}),
    ...(options?.runId ? { run_id: options.runId } : {}),
    ...(options?.leaseToken ? { lease_token: options.leaseToken } : {}),
    ...(options?.mentions && options.mentions.length > 0
      ? { mentions: [...options.mentions] }
      : {}),
    ...(options?.metadata && Object.keys(options.metadata).length > 0
      ? { metadata: options.metadata }
      : {})
  }
}

export function advanceCursorBody(
  clientOperationId: string,
  sequence: number
): { client_operation_id: string; sequence: number } {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    sequence
  }
}

export function realtimeConnectFrame(deviceId: string, cursor: string): string {
  return JSON.stringify({
    type: 'connect',
    protocol_version: CHAT_PROTOCOL_VERSION,
    device_id: deviceId,
    cursor
  })
}

export function realtimeHeartbeatFrame(lastAppliedSeq: number): string {
  return JSON.stringify({
    type: 'heartbeat',
    last_applied_seq: Math.max(0, Math.trunc(lastAppliedSeq))
  })
}

export const parseConversationResponse = (v: unknown): ConversationSnapshot =>
  OpenConversationResponseWire.parse(v).conversation
export const parseConversationPreferencesResponse = (v: unknown): ConversationPreferencesSnapshot =>
  ConversationPreferencesResponseWire.parse(v).preferences
export const parseBootstrapResponse = (v: unknown): ChatBootstrapResponse =>
  BootstrapResponseWire.parse(v)
/** The sent message, with what became of the discussion it asked for. The server writes that into the
 *  message itself except in a private chat, where only this answer says it. */
export function parseSendMessageResponse(v: unknown): MessageSnapshot {
  const { message, discussion_trigger: trigger } = SendMessageResponseWire.parse(v)
  return trigger && !message.metadata?.discussion_trigger
    ? { ...message, metadata: { ...message.metadata, discussion_trigger: trigger } }
    : message
}
export const parseHistoryResponse = (v: unknown): ChatHistoryResponse =>
  HistoryResponseWire.parse(v)
export const parseCursorResponse = (v: unknown): ConversationCursorSnapshot =>
  AdvanceCursorResponseWire.parse(v).cursor
export const parseMessageReadersResponse = (v: unknown): MessageReadersResponse =>
  MessageReadersResponseWire.parse(v)
export const parseSyncResponse = (v: unknown): ChatSyncBatchResponse =>
  SyncBatchResponseWire.parse(v)
export const parseRealtimeTicketResponse = (v: unknown): RealtimeTicketResponse =>
  RealtimeTicketResponseWire.parse(v)
export const parseRealtimeServerFrame = (raw: string): RealtimeServerFrame =>
  RealtimeServerFrameWire.parse(JSON.parse(raw))
export const parseRemoveGroupMemberResponse = (v: unknown): RemoveGroupMemberResponse =>
  RemoveGroupMemberResponseWire.parse(v)
export const parseImportGroupHistoryResponse = (v: unknown): ImportGroupHistoryResponse =>
  ImportGroupHistoryResponseWire.parse(v)
export const parseGroupBotMutationResponse = (v: unknown): GroupBotMutationResponse =>
  GroupBotMutationResponseWire.parse(v)
