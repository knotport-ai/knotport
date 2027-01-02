// Wire schemas and response parsers for Phase 4a unified groups, explicit Bot membership,
// invite links, legacy history import, and Bot directory registration (`docs/api-phase4.md`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema } from './people'
import { BotIdSchema, ClientMessageIdSchema, ConversationIdSchema, type BotId } from './chat-view'

export const GROUP_TITLE_MAX_CODE_UNITS = 80
export const GROUP_IMPORT_MAX_BATCH = 200

export const GroupSpeakingModeWire = lazyZodSchema(() =>
  z.enum(['when_mentioned', 'join_in', 'muted'])
)
export type GroupSpeakingMode = z.infer<typeof GroupSpeakingModeWire>

export const BotMemberSpeakingModeWire = lazyZodSchema(() =>
  z.enum(['conversation', 'when_mentioned', 'join_in', 'muted'])
)
export type BotMemberSpeakingMode = z.infer<typeof BotMemberSpeakingModeWire>

export const BotMentionableByWire = lazyZodSchema(() => z.enum(['members', 'owner']))
export type BotMentionableBy = z.infer<typeof BotMentionableByWire>

export const BotAccessScopeWire = lazyZodSchema(() =>
  z.enum(['participant_conversations', 'private'])
)
export type BotAccessScope = z.infer<typeof BotAccessScopeWire>

export const MessageSenderKindWire = lazyZodSchema(() => z.enum(['person', 'bot', 'system']))
export type MessageSenderKind = z.infer<typeof MessageSenderKindWire>

export const MessageKindWire = lazyZodSchema(() =>
  z.enum(['text', 'bot_reply', 'delegation', 'event', 'bot_invite_request'])
)
export type MessageKind = z.infer<typeof MessageKindWire>

export const BotAvatarDescriptorWire = lazyZodSchema(() =>
  z.object({
    source: z.string().min(1),
    style: z.string().min(1),
    seed: z.string(),
    renderer_version: z.string().nullable().optional().default(null),
    uploaded_asset: z.string().nullable().optional().default(null),
    version: z.number().int().min(1).optional().default(1)
  })
)
export type BotAvatarDescriptor = z.infer<typeof BotAvatarDescriptorWire>

export const BotMemberSnapshotWire = lazyZodSchema(() =>
  z.object({
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    invited_by_account_id: AccountIdSchema,
    display_name: z.string().min(1).max(120),
    avatar_descriptor: BotAvatarDescriptorWire,
    agent_kind: z.string().min(1),
    access_scope: BotAccessScopeWire.default('participant_conversations'),
    mentionable_by: BotMentionableByWire.default('members'),
    speaking_mode: BotMemberSpeakingModeWire.default('conversation'),
    membership_state: z.enum(['active', 'left', 'removed']),
    version: z.number().int().min(1),
    host_online: z.boolean().default(false),
    joined_at: z.string(),
    left_at: z.string().nullable()
  })
)
export type BotMemberSnapshot = z.infer<typeof BotMemberSnapshotWire>

export const MentionWire = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('person'),
      account_id: AccountIdSchema,
      label: z.string().min(1).max(120).optional()
    }),
    z.object({
      kind: z.literal('bot'),
      bot_id: BotIdSchema,
      label: z.string().min(1).max(120).optional()
    })
  ])
)
export type Mention = z.infer<typeof MentionWire>

export const RegisteredBotSnapshotWire = lazyZodSchema(() =>
  z.object({
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    display_name: z.string().min(1).max(120),
    avatar_descriptor: BotAvatarDescriptorWire,
    agent_kind: z.string().min(1),
    access_scope: BotAccessScopeWire,
    is_default_agent: z.boolean().default(false),
    host_online: z.boolean().default(false),
    updated_at: z.string()
  })
)
export type RegisteredBotSnapshot = z.infer<typeof RegisteredBotSnapshotWire>

/** A server that takes bots' own pictures in their directory entries says so, with the largest picture
 *  and the most picture bytes one request may carry. Servers that don't, send nothing. */
export const BotPicturesWire = lazyZodSchema(() =>
  z.object({
    max_data_url_bytes: z.number().int().positive(),
    max_request_bytes: z.number().int().positive()
  })
)
export type BotPicturesCapability = z.infer<typeof BotPicturesWire>

const GroupInviteFieldsWire = lazyZodSchema(() =>
  z.object({
    // Services differ in which of the two names they send.
    id: z.string().min(1).optional(),
    invite_id: z.string().min(1).optional(),
    conversation_id: ConversationIdSchema,
    // Only the answer that creates a link carries it; every other one has the hint.
    token: z.string().min(1).nullish(),
    token_hint: z.string().nullish(),
    created_by_account_id: AccountIdSchema,
    expires_at: z.string().nullable().optional().default(null),
    max_uses: z.number().int().positive().nullable().optional().default(null),
    use_count: z.number().int().min(0).optional().default(0),
    revoked_at: z.string().nullable().optional().default(null),
    created_at: z.string(),
    show_name_in_preview: z.boolean().optional().default(true),
    requires_approval: z.boolean().optional().default(false)
  })
)
export const GroupInviteSnapshotWire = lazyZodSchema(() =>
  GroupInviteFieldsWire.transform(({ id, invite_id, token, token_hint, ...rest }, context) => {
    const inviteId = invite_id ?? id
    if (!inviteId) {
      context.addIssue({ code: 'custom', message: 'A group invite needs an id.' })
      return z.NEVER
    }
    return { ...rest, invite_id: inviteId, token: token ?? null, token_hint: token_hint ?? null }
  })
)
export type GroupInviteSnapshot = z.infer<typeof GroupInviteSnapshotWire>

const GroupJoinRequestWire = lazyZodSchema(() =>
  z.object({
    request_id: z.string().min(1),
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    display_name: z.string(),
    handle: z.string().nullish(),
    avatar_url: z.string().nullish(),
    status: z.string(),
    created_at: z.string()
  })
)
export type GroupJoinRequestSnapshot = z.infer<typeof GroupJoinRequestWire>

export const GroupInvitePreviewSnapshotWire = lazyZodSchema(() =>
  z.object({
    invite_id: z.string().min(1),
    conversation_id: ConversationIdSchema,
    group_title: z.string().min(1),
    group_avatar_asset: z.string().nullable().optional().default(null),
    member_count: z.number().int().min(0),
    bot_count: z.number().int().min(0).optional().default(0),
    expires_at: z.string().nullable().optional().default(null),
    revoked_at: z.string().nullable().optional().default(null)
  })
)
export type GroupInvitePreviewSnapshot = z.infer<typeof GroupInvitePreviewSnapshotWire>

export const GroupBotMemberInputWire = lazyZodSchema(() =>
  z.object({
    bot_id: BotIdSchema,
    mentionable_by: BotMentionableByWire.optional(),
    speaking_mode: BotMemberSpeakingModeWire.optional()
  })
)
export type GroupBotMemberInput = z.infer<typeof GroupBotMemberInputWire>

export const HistoryImportMessageWire = lazyZodSchema(() =>
  z.object({
    client_message_id: ClientMessageIdSchema,
    sender_kind: z.enum(['person', 'bot']),
    sender_bot_id: BotIdSchema.nullable().optional(),
    kind: z.enum(['text', 'bot_reply']),
    body: z.string().min(1),
    original_created_at: z.string().optional()
  })
)
export type HistoryImportMessage = z.infer<typeof HistoryImportMessageWire>

const GroupInviteResponseWire = lazyZodSchema(() => z.object({ invite: GroupInviteSnapshotWire }))
const GroupInvitesListResponseWire = lazyZodSchema(() =>
  z.object({ invites: z.array(GroupInviteSnapshotWire) })
)
const GroupJoinRequestResponseWire = lazyZodSchema(() =>
  z.object({ join_request: GroupJoinRequestWire })
)
const GroupJoinRequestsResponseWire = lazyZodSchema(() =>
  z.object({ join_requests: z.array(GroupJoinRequestWire) })
)
// A link that asks an admin first answers 202 without a conversation.
const GroupInvitePendingWire = lazyZodSchema(() =>
  z.object({ status: z.literal('pending_approval'), join_request_id: z.string().min(1) })
)
const GroupInvitePreviewResponseWire = lazyZodSchema(() =>
  z.object({ invite: GroupInvitePreviewSnapshotWire })
)
const GroupBotsListResponseWire = lazyZodSchema(() =>
  z.object({ bot_members: z.array(BotMemberSnapshotWire) })
)
const RegisterBotsResponseWire = lazyZodSchema(() =>
  z.object({
    device_id: z.string().min(1),
    bots: z.array(RegisteredBotSnapshotWire),
    // Additive: a malformed field must not fail an otherwise valid registration.
    bot_pictures: BotPicturesWire.nullish().catch(null)
  })
)
export type RegisterBotsResponse = z.infer<typeof RegisterBotsResponseWire>
const ListRegisteredBotsResponseWire = lazyZodSchema(() =>
  z.object({ bots: z.array(RegisteredBotSnapshotWire) })
)
const DeleteRegisteredBotResponseWire = lazyZodSchema(() =>
  z.object({ bot_id: BotIdSchema, removed: z.boolean() })
)

export const parseGroupInviteResponse = (v: unknown): GroupInviteSnapshot =>
  GroupInviteResponseWire.parse(v).invite
export const parseGroupInvitesListResponse = (v: unknown): GroupInviteSnapshot[] =>
  GroupInvitesListResponseWire.parse(v).invites
export const parseGroupJoinRequestResponse = (v: unknown): GroupJoinRequestSnapshot =>
  GroupJoinRequestResponseWire.parse(v).join_request
export const parseGroupJoinRequestsResponse = (v: unknown): GroupJoinRequestSnapshot[] =>
  GroupJoinRequestsResponseWire.parse(v).join_requests
export const isGroupInvitePendingApproval = (v: unknown): boolean =>
  GroupInvitePendingWire.safeParse(v).success
export const parseGroupInvitePreviewResponse = (v: unknown): GroupInvitePreviewSnapshot =>
  GroupInvitePreviewResponseWire.parse(v).invite
export const parseGroupBotsListResponse = (v: unknown): BotMemberSnapshot[] =>
  GroupBotsListResponseWire.parse(v).bot_members
export const parseRegisterBotsResponse = (v: unknown): RegisterBotsResponse =>
  RegisterBotsResponseWire.parse(v)
export const parseListRegisteredBotsResponse = (v: unknown): RegisteredBotSnapshot[] =>
  ListRegisteredBotsResponseWire.parse(v).bots
export const parseDeleteRegisteredBotResponse = (v: unknown): { bot_id: BotId; removed: boolean } =>
  DeleteRegisteredBotResponseWire.parse(v)
