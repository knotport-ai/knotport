// Core entity wire schemas for `/v2/chat/*` snapshots (`ConversationSnapshot`, `MessageSnapshot`,
// `ConversationCursorSnapshot`, and `SyncEventSnapshot`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema } from './people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  UuidStringSchema
} from './chat-view'
import {
  BotMemberSnapshotWire,
  GroupSpeakingModeWire,
  MentionWire,
  MessageKindWire,
  MessageSenderKindWire
} from './group-wire'

export const CHAT_PROTOCOL_VERSION = 2
export const CHAT_MAX_BODY_BYTES = 32_768
export const CHAT_ACCOUNT_DELETED_CLOSE_CODE = 4410

export const MemberSnapshotWire = lazyZodSchema(() =>
  z.object({
    account_id: AccountIdSchema,
    display_name: z.string().nullable(),
    avatar_url: z.string().nullable(),
    role: z.enum(['owner', 'admin', 'member']),
    membership_state: z.enum(['active', 'left', 'removed']),
    version: z.number().int().min(1),
    last_delivered_sequence: z.number().int().min(0),
    last_read_sequence: z.number().int().min(0),
    read_outbox_sequence: z.number().int().min(0).default(0),
    joined_at: z.string(),
    left_at: z.string().nullable()
  })
)
export type MemberSnapshot = z.infer<typeof MemberSnapshotWire>

export const ConversationPreferencesWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    version: z.number().int().min(1),
    pinned_at: z.string().nullable(),
    marked_unread_at: z.string().nullable(),
    muted_until: z.string().nullable()
  })
)
export type ConversationPreferencesSnapshot = z.infer<typeof ConversationPreferencesWire>

export const ConversationSnapshotWire = lazyZodSchema(() =>
  z.object({
    id: ConversationIdSchema,
    kind: z.enum(['direct', 'group']),
    version: z.number().int().min(1),
    created_by_account_id: AccountIdSchema,
    origin: z.enum(['native', 'imported']),
    group_title: z.string().nullable().optional(),
    group_avatar_asset: z.string().nullable().optional(),
    speaking_mode: GroupSpeakingModeWire.optional(),
    closed_at: z.string().nullable().optional(),
    closed_by_account_id: AccountIdSchema.nullable().optional(),
    history_import_completed_at: z.string().nullable().optional(),
    latest_message_sequence: z.number().int().min(0),
    created_at: z.string(),
    updated_at: z.string(),
    members: z.array(MemberSnapshotWire),
    bot_members: z.array(BotMemberSnapshotWire).optional(),
    preferences: ConversationPreferencesWire
  })
)
export type ConversationSnapshot = z.infer<typeof ConversationSnapshotWire>

export const MessageSnapshotWire = lazyZodSchema(() =>
  z.object({
    id: ServerMessageIdSchema,
    client_message_id: ClientMessageIdSchema,
    conversation_id: ConversationIdSchema,
    conversation_sequence: z.number().int().min(1),
    sender_account_id: AccountIdSchema,
    sender_kind: MessageSenderKindWire.optional(),
    sender_bot_id: BotIdSchema.nullable().optional(),
    kind: MessageKindWire,
    body: z.string(),
    body_format: z.enum(['plain', 'e2e-v1']),
    reply_to_message_id: ServerMessageIdSchema.nullable(),
    mentions: z.array(MentionWire).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    version: z.number().int().min(1),
    created_at: z.string(),
    edited_at: z.string().nullable(),
    deleted_at: z.string().nullable()
  })
)
export type MessageSnapshot = z.infer<typeof MessageSnapshotWire>

export const ConversationCursorWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    last_delivered_sequence: z.number().int().min(0),
    last_read_sequence: z.number().int().min(0)
  })
)
export type ConversationCursorSnapshot = z.infer<typeof ConversationCursorWire>

export const SyncEventWire = lazyZodSchema(() =>
  z.object({
    stream_seq: z.number().int().min(1),
    event_id: UuidStringSchema,
    protocol_version: z.literal(CHAT_PROTOCOL_VERSION),
    type: z.string().min(1),
    critical: z.boolean(),
    conversation_id: ConversationIdSchema.nullable(),
    entity_id: z.string().nullable(),
    entity_version: z.number().int().min(1).nullable(),
    occurred_at: z.string(),
    payload: z.record(z.string(), z.unknown())
  })
)
export type SyncEventSnapshot = z.infer<typeof SyncEventWire>
