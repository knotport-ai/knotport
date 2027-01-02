// Request body builders for Phase 4a unified group, invite, bot-membership, and legacy import routes.
import { AccountIdSchema, type AccountId } from './people'
import {
  BotIdSchema,
  ConversationIdSchema,
  UuidStringSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId
} from './chat-view'
import {
  GROUP_IMPORT_MAX_BATCH,
  GROUP_TITLE_MAX_CODE_UNITS,
  HistoryImportMessageWire,
  type BotMemberSpeakingMode,
  type BotMentionableBy,
  type GroupBotMemberInput,
  type GroupSpeakingMode,
  type HistoryImportMessage
} from './group-wire'

export function createGroupConversationBody(args: {
  clientOperationId: string
  conversationId?: ConversationId
  groupTitle: string
  groupAvatarAsset?: string | null
  speakingMode?: GroupSpeakingMode
  origin?: 'native' | 'imported'
  expectHistoryImport?: boolean
  memberAccountIds?: readonly AccountId[]
  botMembers?: readonly GroupBotMemberInput[]
}): {
  client_operation_id: string
  kind: 'group'
  conversation_id?: ConversationId
  group_title: string
  group_avatar_asset: string | null
  speaking_mode: GroupSpeakingMode
  origin: 'native' | 'imported'
  expect_history_import: boolean
  member_account_ids: AccountId[]
  bot_members: GroupBotMemberInput[]
} {
  const title = args.groupTitle.trim()
  if (!title || title.length > GROUP_TITLE_MAX_CODE_UNITS) {
    throw new Error(`Invalid group_title length: ${title.length}`)
  }
  const origin = args.origin ?? 'native'
  return {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId),
    kind: 'group',
    ...(args.conversationId
      ? { conversation_id: ConversationIdSchema.parse(args.conversationId) }
      : {}),
    group_title: title,
    group_avatar_asset: args.groupAvatarAsset ?? null,
    speaking_mode: args.speakingMode ?? 'when_mentioned',
    origin,
    expect_history_import: origin === 'imported' ? (args.expectHistoryImport ?? true) : false,
    member_account_ids: [...(args.memberAccountIds ?? [])],
    bot_members: [...(args.botMembers ?? [])]
  }
}

export function updateGroupConversationBody(args: {
  clientOperationId: string
  groupTitle?: string
  speakingMode?: GroupSpeakingMode
  groupAvatarAsset?: string | null
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId)
  }
  if (args.groupTitle !== undefined) {
    const trimmed = args.groupTitle.trim()
    if (!trimmed || trimmed.length > GROUP_TITLE_MAX_CODE_UNITS) {
      throw new Error(`Invalid group_title length: ${trimmed.length}`)
    }
    payload.group_title = trimmed
  }
  if (args.speakingMode !== undefined) {
    payload.speaking_mode = args.speakingMode
  }
  if (args.groupAvatarAsset !== undefined) {
    payload.group_avatar_asset = args.groupAvatarAsset
  }
  return payload
}

export function importGroupHistoryBody(args: {
  clientOperationId: string
  finalize: boolean
  messages: readonly {
    clientMessageId: ClientMessageId
    senderKind: 'person' | 'bot'
    senderBotId?: BotId | null
    kind: 'text' | 'bot_reply'
    body: string
    originalCreatedAt?: string
  }[]
}): {
  client_operation_id: string
  finalize: boolean
  messages: HistoryImportMessage[]
} {
  if (args.messages.length > GROUP_IMPORT_MAX_BATCH) {
    throw new Error(`History import batch exceeds ${GROUP_IMPORT_MAX_BATCH} messages`)
  }
  return {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId),
    finalize: args.finalize,
    messages: args.messages.map((m) =>
      HistoryImportMessageWire.parse({
        client_message_id: m.clientMessageId,
        sender_kind: m.senderKind,
        ...(m.senderBotId ? { sender_bot_id: m.senderBotId } : {}),
        kind: m.kind,
        body: m.body,
        ...(m.originalCreatedAt ? { original_created_at: m.originalCreatedAt } : {})
      })
    )
  }
}

export function addGroupMembersBody(
  clientOperationId: string,
  memberAccountIds: readonly AccountId[]
): { client_operation_id: string; member_account_ids: AccountId[] } {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    member_account_ids: [...memberAccountIds]
  }
}

export function transferGroupOwnerBody(args: {
  clientOperationId: string
  accountId: AccountId
  role?: 'owner' | 'admin' | 'member'
}): { client_operation_id: string; account_id: AccountId; role: 'owner' | 'admin' | 'member' } {
  return {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId),
    account_id: AccountIdSchema.parse(args.accountId),
    role: args.role ?? 'owner'
  }
}

export function inviteGroupBotBody(args: {
  clientOperationId?: string
  botId: BotId
  mentionableBy?: BotMentionableBy
  speakingMode?: BotMemberSpeakingMode
}): Record<string, unknown> {
  return {
    ...(args.clientOperationId
      ? { client_operation_id: UuidStringSchema.parse(args.clientOperationId) }
      : {}),
    bot_id: BotIdSchema.parse(args.botId),
    ...(args.mentionableBy ? { mentionable_by: args.mentionableBy } : {}),
    ...(args.speakingMode ? { speaking_mode: args.speakingMode } : {})
  }
}

export function updateGroupBotBody(args: {
  clientOperationId?: string
  mentionableBy?: BotMentionableBy
  speakingMode?: BotMemberSpeakingMode
}): Record<string, unknown> {
  return {
    ...(args.clientOperationId
      ? { client_operation_id: UuidStringSchema.parse(args.clientOperationId) }
      : {}),
    ...(args.mentionableBy ? { mentionable_by: args.mentionableBy } : {}),
    ...(args.speakingMode ? { speaking_mode: args.speakingMode } : {})
  }
}

export function createGroupInviteBody(args: {
  clientOperationId?: string
  expiresInSeconds?: number
  maxUses?: number
  showNameInPreview?: boolean
  requiresApproval?: boolean
}): Record<string, unknown> {
  return {
    ...(args.clientOperationId
      ? { client_operation_id: UuidStringSchema.parse(args.clientOperationId) }
      : {}),
    ...(args.expiresInSeconds !== undefined ? { expires_in_seconds: args.expiresInSeconds } : {}),
    ...(args.maxUses !== undefined ? { max_uses: args.maxUses } : {}),
    // Sent only when they differ from the defaults: a service from before them refuses unknown fields.
    ...(args.showNameInPreview === false ? { show_name_in_preview: false } : {}),
    ...(args.requiresApproval ? { requires_approval: true } : {})
  }
}

export function updateGroupInviteBody(args: {
  showNameInPreview?: boolean
  requiresApproval?: boolean
}): Record<string, unknown> {
  return {
    ...(args.showNameInPreview === undefined
      ? {}
      : { show_name_in_preview: args.showNameInPreview }),
    ...(args.requiresApproval === undefined ? {} : { requires_approval: args.requiresApproval })
  }
}
