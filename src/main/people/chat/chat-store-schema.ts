// Row shapes and parsers for per-account direct and unified group chat.
import type {
  Mention,
  ConversationPreferencesSnapshot
} from '../../../shared/conversations/chat-wire'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId,
  type ConversationSyncState,
  type GroupBotMemberView,
  type GroupPersonMemberView,
  type GroupSpeakingModeView,
  type MessageFailedBotView,
  type MessageFailureReason,
  type MessageKindView,
  type MessageMentionView,
  type MessageSenderKindView,
  type ServerMessageId
} from '../../../shared/conversations/chat-view'

export { CHAT_STORE_DDL, CHAT_STORE_SCHEMA_VERSION, migrateChatStoreSchema } from './chat-store-ddl'
export {
  projectConversationView,
  projectGroupConversationView,
  projectMessageDeliveryState,
  projectMessageView
} from './chat-store-projectors'

export type StoredConversationRow = {
  id: ConversationId
  kind: 'direct' | 'group'
  peerAccountId: AccountId | null
  peerActive: boolean
  version: number
  lastSeq: number
  deliveredSeq: number
  readSeq: number
  ackedDeliveredSeq: number
  ackedReadSeq: number
  peerDeliveredSeq: number
  peerReadSeq: number
  readOutboxSeq: number
  historyFloorSeq: number
  updatedAt: string
  groupTitle: string | null
  groupAvatarAsset: string | null
  speakingMode: GroupSpeakingModeView
  origin: 'native' | 'imported'
  syncState: ConversationSyncState
  clientOperationId: string | null
  folderWorkspaceId: string | null
  closedAt: string | null
  closedByAccountId: AccountId | null
  mutedUntil?: string | null
  markedUnreadAt?: string | null
  preferencesVersion?: number
  sidebarOrder: number | null
}

export type StoredMessageRow = {
  convId: ConversationId
  clientId: ClientMessageId
  serverId: string | null
  serverSeq: number | null
  localOrder: number
  sender: AccountId
  senderKind: MessageSenderKindView
  senderBotId: BotId | null
  kind: MessageKindView
  body: string
  version: number
  editedAt: string | null
  bodyFormat: 'plain' | 'e2e-v1' | null
  mentions: MessageMentionView[]
  metadata: Record<string, unknown>
  createdAt: string
  state: 'queued' | 'sending' | 'sent' | 'failed' | 'local'
  failureReason: MessageFailureReason | null
  failedBots: MessageFailedBotView[]
  replyToMessageId: string | null
}

export type StoredOutboxRow = {
  clientId: ClientMessageId
  convId: ConversationId
  body: string
  mentions: MessageMentionView[]
  metadata: Record<string, unknown>
  replyToMessageId: ServerMessageId | null
  kind: 'text' | 'bot_reply'
  senderBotId: BotId | null
  localOrder: number
  attempts: number
  nextAt: number
  lastError: string | null
}

export type StoredGroupCreateOutboxRow = {
  convId: ConversationId
  clientOperationId: string
  payloadJson: string
  attempts: number
  nextAt: number
  lastError: string | null
}

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) {
    return fallback
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: local SQLite JSON column written by this store with matching schema; falls back on parse error.
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function parseConversationRow(row: Record<string, unknown>): StoredConversationRow {
  const rawSpeaking = String(row.speaking_mode ?? 'when_mentioned')
  return {
    id: ConversationIdSchema.parse(String(row.id)),
    kind: String(row.kind ?? 'direct') === 'group' ? 'group' : 'direct',
    peerAccountId: row.peer_account_id ? AccountIdSchema.parse(String(row.peer_account_id)) : null,
    peerActive: Number(row.peer_active) !== 0,
    version: Number(row.version),
    lastSeq: Number(row.last_seq),
    deliveredSeq: Number(row.delivered_seq),
    readSeq: Number(row.read_seq),
    ackedDeliveredSeq: Number(row.acked_delivered_seq),
    ackedReadSeq: Number(row.acked_read_seq),
    peerDeliveredSeq: Number(row.peer_delivered_seq),
    peerReadSeq: Number(row.peer_read_seq),
    readOutboxSeq: Number(row.read_outbox_seq),
    historyFloorSeq: Number(row.history_floor_seq),
    updatedAt: String(row.updated_at),
    groupTitle: row.group_title ? String(row.group_title) : null,
    groupAvatarAsset: row.group_avatar_asset ? String(row.group_avatar_asset) : null,
    speakingMode:
      rawSpeaking === 'join_in' || rawSpeaking === 'muted' ? rawSpeaking : 'when_mentioned',
    origin: String(row.origin ?? 'native') === 'imported' ? 'imported' : 'native',
    syncState:
      String(row.sync_state ?? 'synced') === 'pending_create' ? 'pending_create' : 'synced',
    clientOperationId: row.client_operation_id ? String(row.client_operation_id) : null,
    folderWorkspaceId: row.folder_workspace_id ? String(row.folder_workspace_id) : null,
    closedAt: row.closed_at ? String(row.closed_at) : null,
    closedByAccountId: row.closed_by_account_id
      ? AccountIdSchema.parse(String(row.closed_by_account_id))
      : null,
    mutedUntil: typeof row.muted_until === 'string' ? row.muted_until : null,
    markedUnreadAt: typeof row.marked_unread_at === 'string' ? row.marked_unread_at : null,
    preferencesVersion: Number(row.preferences_version ?? 0),
    sidebarOrder:
      row.sidebar_order !== null && row.sidebar_order !== undefined
        ? Number(row.sidebar_order)
        : null
  }
}

const VALID_FAILURE_REASONS = new Map<string, MessageFailureReason>([
  ['blocked', 'blocked'],
  ['not-contact', 'not-contact'],
  ['device-pending-review', 'device-pending-review'],
  ['forbidden', 'forbidden'],
  ['peer-unavailable', 'peer-unavailable'],
  ['too-large', 'too-large'],
  ['empty', 'empty'],
  ['closed', 'closed'],
  ['bot-not-in-group', 'bot-not-in-group'],
  ['bot-not-registered', 'bot-not-registered'],
  ['bot-host-unavailable', 'bot-host-unavailable'],
  ['bot-signature-rejected', 'bot-signature-rejected'],
  ['bot-ownership-forbidden', 'bot-ownership-forbidden'],
  ['bot-mention-owner-only', 'bot-mention-owner-only'],
  ['bot-unavailable', 'bot-unavailable'],
  ['last-group-admin', 'last-group-admin'],
  ['last-group-member', 'last-group-member'],
  ['invite-invalid', 'invite-invalid'],
  ['delegation-forbidden', 'delegation-forbidden'],
  ['delegation-contacts-only', 'delegation-contacts-only'],
  ['delegation-disabled', 'delegation-disabled'],
  ['delegation-pass-not-allowed', 'delegation-pass-not-allowed'],
  ['delegation-state-conflict', 'delegation-state-conflict'],
  ['rejected', 'rejected']
])

export function parseMessageRow(row: Record<string, unknown>): StoredMessageRow {
  const rawState = String(row.state)
  const rawSenderKind = String(row.sender_kind ?? 'person')
  const rawKind = String(row.kind ?? 'text')
  return {
    convId: ConversationIdSchema.parse(String(row.conv_id)),
    clientId: ClientMessageIdSchema.parse(String(row.client_id)),
    serverId: row.server_id ? String(row.server_id) : null,
    serverSeq:
      row.server_seq !== null && row.server_seq !== undefined ? Number(row.server_seq) : null,
    localOrder: Number(row.local_order),
    sender: AccountIdSchema.parse(String(row.sender)),
    senderKind: rawSenderKind === 'bot' || rawSenderKind === 'system' ? rawSenderKind : 'person',
    senderBotId: row.sender_bot_id ? BotIdSchema.parse(String(row.sender_bot_id)) : null,
    kind:
      rawKind === 'bot_reply' ||
      rawKind === 'delegation' ||
      rawKind === 'event' ||
      rawKind === 'bot_invite_request'
        ? rawKind
        : 'text',
    body: String(row.body),
    version: Number(row.version ?? 0),
    editedAt: typeof row.edited_at === 'string' ? row.edited_at : null,
    bodyFormat:
      row.body_format === 'plain' || row.body_format === 'e2e-v1' ? row.body_format : null,
    mentions: parseJsonSafe<MessageMentionView[]>(row.mentions_json, []),
    metadata: parseJsonSafe<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: String(row.created_at),
    state:
      rawState === 'sending' || rawState === 'sent' || rawState === 'failed' || rawState === 'local'
        ? rawState
        : 'queued',
    failureReason: row.failure_reason
      ? (VALID_FAILURE_REASONS.get(String(row.failure_reason)) ?? null)
      : null,
    failedBots: parseJsonSafe<MessageFailedBotView[]>(row.failed_bots_json, []),
    replyToMessageId: row.reply_to_message_id ? String(row.reply_to_message_id) : null
  }
}

export function parsePersonMemberRow(row: Record<string, unknown>): GroupPersonMemberView {
  const rawRole = String(row.role ?? 'member')
  const rawState = String(row.membership_state ?? 'active')
  return {
    kind: 'person',
    accountId: AccountIdSchema.parse(String(row.account_id)),
    displayName: String(row.display_name ?? ''),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    role: rawRole === 'owner' || rawRole === 'admin' ? rawRole : 'member',
    membershipState: rawState === 'left' || rawState === 'removed' ? rawState : 'active',
    lastDeliveredSequence: Number(row.last_delivered_seq ?? 0),
    lastReadSequence: Number(row.last_read_seq ?? 0),
    joinedAt: String(row.joined_at),
    leftAt: row.left_at ? String(row.left_at) : null
  }
}

export function parseBotMemberRow(row: Record<string, unknown>): GroupBotMemberView {
  const rawSpeaking = String(row.speaking_mode ?? 'conversation')
  const rawState = String(row.membership_state ?? 'active')
  return {
    kind: 'bot',
    botId: BotIdSchema.parse(String(row.bot_id)),
    ownerAccountId: AccountIdSchema.parse(String(row.owner_account_id)),
    invitedByAccountId: AccountIdSchema.parse(String(row.invited_by_account_id)),
    displayName: String(row.display_name),
    avatarDescriptor: parseJsonSafe<GroupBotMemberView['avatarDescriptor']>(
      row.avatar_descriptor_json,
      {
        source: 'generated',
        style: 'gaze-3d',
        seed: String(row.bot_id),
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      }
    ),
    agentKind: String(row.agent_kind),
    accessScope: String(row.access_scope) === 'private' ? 'private' : 'participant_conversations',
    mentionableBy: String(row.mentionable_by ?? 'members') === 'owner' ? 'owner' : 'members',
    speakingMode:
      rawSpeaking === 'when_mentioned' || rawSpeaking === 'join_in' || rawSpeaking === 'muted'
        ? rawSpeaking
        : 'conversation',
    membershipState: rawState === 'left' || rawState === 'removed' ? rawState : 'active',
    hostOnline: Number(row.host_online ?? 0) !== 0,
    joinedAt: String(row.joined_at),
    leftAt: row.left_at ? String(row.left_at) : null
  }
}

export function wireMentionsToView(mentions: readonly Mention[]): MessageMentionView[] {
  return mentions.map((m) =>
    m.kind === 'person'
      ? { kind: 'person', accountId: m.account_id, ...(m.label ? { label: m.label } : {}) }
      : { kind: 'bot', botId: m.bot_id, ...(m.label ? { label: m.label } : {}) }
  )
}

type StoredConversationPreferences = {
  mutedUntil: string | null
  markedUnreadAt: string | null
  preferencesVersion: number
}

export function mergeConversationPreferences(
  existing: StoredConversationRow | null,
  preferences: ConversationPreferencesSnapshot
): StoredConversationPreferences {
  const version = existing?.preferencesVersion ?? 0
  return preferences.version >= version
    ? {
        mutedUntil: preferences.muted_until,
        markedUnreadAt: preferences.marked_unread_at,
        preferencesVersion: preferences.version
      }
    : {
        mutedUntil: existing?.mutedUntil ?? null,
        markedUnreadAt: existing?.markedUnreadAt ?? null,
        preferencesVersion: version
      }
}
