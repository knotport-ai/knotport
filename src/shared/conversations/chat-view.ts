// Direct 1:1 and unified group conversations and messages as main projects them from the local
// SQLite store and `/v2/chat/*` sync stream for the renderer over IPC.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AccountId } from './people'
import type { BotDirectoryView } from './bot-host-wire'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const UuidStringSchema = lazyZodSchema(() => z.string().trim().regex(UUID_PATTERN))

export const ConversationIdSchema = lazyZodSchema(() => UuidStringSchema.brand<'ConversationId'>())
export type ConversationId = z.infer<typeof ConversationIdSchema>

export const ClientMessageIdSchema = lazyZodSchema(() =>
  UuidStringSchema.brand<'ClientMessageId'>()
)
export type ClientMessageId = z.infer<typeof ClientMessageIdSchema>

export const ServerMessageIdSchema = lazyZodSchema(() =>
  UuidStringSchema.brand<'ServerMessageId'>()
)
export type ServerMessageId = z.infer<typeof ServerMessageIdSchema>

export const BotIdSchema = lazyZodSchema(() => z.string().trim().min(1).max(128).brand<'BotId'>())
export type BotId = z.infer<typeof BotIdSchema>

export const DelegationIdSchema = lazyZodSchema(() => UuidStringSchema.brand<'DelegationId'>())
export type DelegationId = z.infer<typeof DelegationIdSchema>

export type MessageDeliveryState = 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed'

export type MessageFailureReason =
  | 'blocked'
  | 'not-contact'
  | 'device-pending-review'
  | 'forbidden'
  | 'peer-unavailable'
  | 'too-large'
  | 'empty'
  | 'closed'
  | 'bot-not-in-group'
  | 'bot-not-registered'
  | 'bot-host-unavailable'
  | 'bot-ownership-forbidden'
  | 'bot-mention-owner-only'
  | 'bot-unavailable'
  | 'last-group-admin'
  | 'last-group-member'
  | 'invite-invalid'
  | 'delegation-forbidden'
  | 'delegation-contacts-only'
  | 'delegation-disabled'
  | 'delegation-pass-not-allowed'
  | 'delegation-state-conflict'
  | 'rejected'

export type GroupSpeakingModeView = 'when_mentioned' | 'join_in' | 'muted'
export type BotMemberSpeakingModeView = 'conversation' | 'when_mentioned' | 'join_in' | 'muted'
export type BotMentionableByView = 'members' | 'owner'
export type ConversationSyncState = 'synced' | 'pending_create'
export type MessageSenderKindView = 'person' | 'bot' | 'system'
export type MessageKindView = 'text' | 'bot_reply' | 'delegation' | 'event' | 'bot_invite_request'

export type MessageMentionView =
  | { kind: 'person'; accountId: AccountId; label?: string }
  | { kind: 'bot'; botId: BotId; label?: string }

export type GroupPersonMemberView = {
  kind: 'person'
  accountId: AccountId
  displayName: string
  avatarUrl: string | null
  role: 'owner' | 'admin' | 'member'
  membershipState: 'active' | 'left' | 'removed'
  lastDeliveredSequence: number
  lastReadSequence: number
  joinedAt: string
  leftAt: string | null
}

export type GroupBotMemberView = {
  kind: 'bot'
  botId: BotId
  ownerAccountId: AccountId
  invitedByAccountId: AccountId
  displayName: string
  avatarDescriptor: {
    source: string
    style: string
    seed: string
    rendererVersion: string | null
    uploadedAsset: string | null
    version: number
  }
  agentKind: string
  accessScope: 'participant_conversations' | 'private'
  mentionableBy: BotMentionableByView
  speakingMode: BotMemberSpeakingModeView
  membershipState: 'active' | 'left' | 'removed'
  hostOnline: boolean
  joinedAt: string
  leftAt: string | null
}

export type GroupMemberView = GroupPersonMemberView | GroupBotMemberView

export type MessageView = {
  clientId: ClientMessageId
  serverId: ServerMessageId | null
  conversationId: ConversationId
  serverSeq: number | null
  senderId: AccountId
  senderKind?: MessageSenderKindView
  senderBotId?: BotId | null
  kind?: MessageKindView
  body: string
  mentions?: MessageMentionView[]
  metadata?: Record<string, unknown>
  createdAt: string
  state: MessageDeliveryState
  failureReason: MessageFailureReason | null
  /** Set only on a pushed tombstone: the message was deleted for everyone and must leave transcripts. */
  deletedAt?: string
}

export type LastMessagePreview = {
  clientId: ClientMessageId
  senderId: AccountId
  senderKind?: MessageSenderKindView
  senderBotId?: BotId | null
  kind?: MessageKindView
  body: string
  metadata?: Record<string, unknown>
  createdAt: string
  serverSeq: number | null
  state: MessageDeliveryState
}

/** Identifies deprecated "Asked to bring a bot" prompt/system rows that should stay hidden in UI and previews. */
export function isBotInviteRequestMessage(
  message:
    | Pick<MessageView, 'kind' | 'senderKind' | 'body' | 'metadata'>
    | Pick<LastMessagePreview, 'kind' | 'senderKind' | 'body'>
): boolean {
  if (message.kind === 'bot_invite_request') {
    return true
  }
  const eventType =
    'metadata' in message && message.metadata ? String(message.metadata.event ?? '') : ''
  if (eventType === 'bot_invite_requested') {
    return true
  }
  const trimmed = message.body.trim().toLowerCase()
  if (trimmed === 'asked to bring a bot') {
    return true
  }
  if (
    (message.kind === 'event' || message.senderKind === 'system') &&
    /asked .+ to bring a bot$/.test(trimmed)
  ) {
    return true
  }
  return false
}

export type DirectConversationView = {
  id: ConversationId
  peerAccountId: AccountId
  peerActive: boolean
  botMembers?: GroupBotMemberView[]
  latestSequence: number
  deliveredSequence: number
  readSequence: number
  peerDeliveredSequence: number
  peerReadSequence: number
  readOutboxSequence: number
  unreadCount: number
  lastMessage: LastMessagePreview | null
  updatedAt: string
}

export type GroupConversationView = {
  id: ConversationId
  kind: 'group'
  title: string
  groupAvatarAsset: string | null
  origin: 'native' | 'imported'
  syncState: ConversationSyncState
  folderWorkspaceId: string | null
  speakingMode: GroupSpeakingModeView
  closedAt: string | null
  closedByAccountId: AccountId | null
  members: GroupPersonMemberView[]
  botMembers: GroupBotMemberView[]
  latestSequence: number
  deliveredSequence: number
  readSequence: number
  unreadCount: number
  needsYouCount: number
  lastMessage: LastMessagePreview | null
  sidebarOrder: number | null
  updatedAt: string
}

export type ChatHistoryPage<Conversation = DirectConversationView> = {
  conversation: Conversation
  /** Oldest first for transcript rendering, with pending/failed local outbox rows at the end of the newest page. */
  messages: MessageView[]
  nextBeforeSequence: number | null
  hasMore: boolean
}

export type GroupHistoryPage = ChatHistoryPage<GroupConversationView>

export type GroupInviteView = {
  inviteId: string
  conversationId: ConversationId
  token: string
  createdByAccountId: AccountId
  expiresAt: string | null
  maxUses: number | null
  useCount: number
  revokedAt: string | null
  createdAt: string
}

export type GroupInvitePreviewView = {
  inviteId: string
  conversationId: ConversationId
  groupTitle: string
  groupAvatarAsset: string | null
  memberCount: number
  botCount: number
  expiresAt: string | null
  revokedAt: string | null
}

export type MessageReaderView = {
  accountId: AccountId
  readAt: string | null
}

export type ChatError =
  | { kind: 'off' }
  | { kind: 'not-found' }
  | { kind: 'refused'; reason: MessageFailureReason }
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  | { kind: 'unreachable' }

export type ChatResult<T> = { ok: true; value: T } | { ok: false; error: ChatError }

export type ActiveAgentRunView = {
  runId: string
  conversationId: ConversationId
  botId: BotId
  ownerAccountId: AccountId
  state: 'queued' | 'claimed' | 'working' | 'offline'
  startedAt: number | null
  stepLabel: string | null
  triggerMessageId?: ServerMessageId | null
  threadId?: string | null
}

export type EndedAgentRunView = {
  runId: string
  botId: BotId
  outcome: 'completed' | 'quiet' | 'failed' | 'canceled'
  replyMessageId: ServerMessageId | null
  triggerMessageId: ServerMessageId | null
}

export type ChatSnapshot =
  | { status: 'off' }
  | {
      status: 'ready'
      accountId: AccountId
      reachable: boolean
      realtimeConnected: boolean
      botDirectory?: BotDirectoryView
      conversationsByPeer: Partial<Record<AccountId, DirectConversationView>>
      groups?: GroupConversationView[]
      botSessionIdsByConversation?: Partial<Record<ConversationId, string[]>>
      activeAgentRunsByConversation?: Partial<Record<ConversationId, ActiveAgentRunView[]>>
      recentlyEndedAgentRunsByConversation?: Partial<Record<ConversationId, EndedAgentRunView[]>>
      revision: number
    }

export type ChatChangedEvent = {
  snapshot: ChatSnapshot
  touchedConversationIds: ConversationId[]
  /** Newly persisted server messages pushed alongside `snapshot` so open transcripts render them in the same frame. */
  pushedMessages?: MessageView[]
}

export const CHAT_CHANGED_CHANNEL = 'chat:changed'

export const CHAT_IPC_CHANNELS = {
  snapshot: 'chat:snapshot',
  refreshBotDirectory: 'chat:refreshBotDirectory',
  open: 'chat:open',
  history: 'chat:history',
  send: 'chat:send',
  retry: 'chat:retry',
  discard: 'chat:discard',
  deleteMessage: 'chat:deleteMessage',
  markRead: 'chat:markRead',
  createGroup: 'chat:createGroup',
  updateGroup: 'chat:updateGroup',
  addGroupMembers: 'chat:addGroupMembers',
  removeGroupMember: 'chat:removeGroupMember',
  leaveGroup: 'chat:leaveGroup',
  transferGroupOwner: 'chat:transferGroupOwner',
  closeGroup: 'chat:closeGroup',
  createGroupInvite: 'chat:createGroupInvite',
  listGroupInvites: 'chat:listGroupInvites',
  revokeGroupInvite: 'chat:revokeGroupInvite',
  previewGroupInvite: 'chat:previewGroupInvite',
  acceptGroupInvite: 'chat:acceptGroupInvite',
  inviteGroupBot: 'chat:inviteGroupBot',
  updateGroupBot: 'chat:updateGroupBot',
  removeGroupBot: 'chat:removeGroupBot',
  requestGroupBot: 'chat:requestGroupBot',
  groupHistory: 'chat:groupHistory',
  listMessageReaders: 'chat:listMessageReaders',
  listDelegations: 'chat:listDelegations',
  getDelegation: 'chat:getDelegation',
  createDelegation: 'chat:createDelegation',
  acceptDelegation: 'chat:acceptDelegation',
  askBackDelegation: 'chat:askBackDelegation',
  answerDelegation: 'chat:answerDelegation',
  completeDelegation: 'chat:completeDelegation',
  declineDelegation: 'chat:declineDelegation',
  passToPersonDelegation: 'chat:passToPersonDelegation',
  failDelegation: 'chat:failDelegation',
  withdrawDelegation: 'chat:withdrawDelegation',
  ensureScope: 'chat:ensureScope'
} as const
