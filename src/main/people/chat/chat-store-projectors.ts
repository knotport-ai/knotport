// Pure view projectors from local SQLite rows to renderer-facing `MessageView`,
// `DirectConversationView`, and `GroupConversationView`.
import type { AccountId } from '../../../shared/conversations/people'
import {
  ServerMessageIdSchema,
  type ConversationId,
  type DirectConversationView,
  type GroupBotMemberView,
  type GroupConversationView,
  type GroupPersonMemberView,
  type LastMessagePreview,
  type MessageDeliveryState,
  type MessageView
} from '../../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import { chatAttachmentPreviews } from '../../../shared/conversations/chat-attachment-preview'
import { extractMessageThreadId } from '../../../shared/conversations/message-thread'
import type { StoredConversationRow, StoredMessageRow } from './chat-store-schema'

export function projectMessageDeliveryState(
  msg: StoredMessageRow,
  conv: StoredConversationRow,
  viewerAccountId: AccountId
): MessageDeliveryState {
  if (msg.serverSeq === null) {
    return msg.state === 'sent' ? 'queued' : msg.state
  }
  if (msg.sender !== viewerAccountId || msg.senderKind !== 'person') {
    return msg.serverSeq <= conv.readSeq ? 'read' : 'delivered'
  }
  if (msg.serverSeq <= Math.max(conv.peerReadSeq, conv.readOutboxSeq)) {
    return 'read'
  }
  return msg.serverSeq <= conv.peerDeliveredSeq ? 'delivered' : 'sent'
}

export function projectMessageView(
  msg: StoredMessageRow,
  conv: StoredConversationRow,
  viewerAccountId: AccountId
): MessageView {
  return {
    clientId: msg.clientId,
    serverId: msg.serverId ? ServerMessageIdSchema.parse(msg.serverId) : null,
    conversationId: msg.convId,
    serverSeq: msg.serverSeq,
    ...(msg.serverSeq === null && msg.state === 'local'
      ? { archivedSequence: msg.localOrder }
      : {}),
    senderId: msg.sender,
    senderKind: msg.senderKind,
    senderBotId: msg.senderBotId,
    kind: msg.kind,
    body: msg.body,
    version: msg.version,
    editedAt: msg.editedAt,
    bodyFormat: msg.bodyFormat,
    mentions: msg.mentions,
    metadata: msg.metadata,
    createdAt: msg.createdAt,
    state: projectMessageDeliveryState(msg, conv, viewerAccountId),
    failureReason: msg.serverSeq === null && msg.state === 'failed' ? msg.failureReason : null,
    ...(msg.serverSeq === null && msg.state === 'failed' && msg.failedBots.length > 0
      ? { failedBots: msg.failedBots }
      : {}),
    replyToMessageId: msg.replyToMessageId
      ? ServerMessageIdSchema.parse(msg.replyToMessageId)
      : null
  }
}

/** What a transcript needs to drop a message the server deleted for everyone. */
export function projectDeletedMessageView(
  snapshot: MessageSnapshot,
  conversationId: ConversationId = snapshot.conversation_id
): MessageView {
  return {
    clientId: snapshot.client_message_id,
    serverId: snapshot.id,
    conversationId,
    serverSeq: snapshot.conversation_sequence,
    senderId: snapshot.sender_account_id,
    body: '',
    createdAt: snapshot.created_at,
    state: 'sent',
    failureReason: null,
    version: snapshot.version,
    deletedAt: snapshot.deleted_at ?? snapshot.created_at
  }
}

/** Only what a preview reads: attachments lose their inline payloads, which can be megabytes. */
function projectPreviewMetadata(row: StoredMessageRow): Record<string, unknown> | undefined {
  const { attachments: _payloads, ...rest } = row.metadata
  const kept = row.kind === 'event' || extractMessageThreadId(row.metadata) !== null ? rest : {}
  const attachments = chatAttachmentPreviews(row.metadata)
  const metadata = attachments.length > 0 ? { ...kept, attachments } : kept
  return Object.keys(metadata).length > 0 ? metadata : undefined
}

function projectLastMessage(
  lastMessageRow: StoredMessageRow | null,
  conv: StoredConversationRow,
  viewerAccountId: AccountId
): LastMessagePreview | null {
  if (!lastMessageRow) {
    return null
  }
  const metadata = projectPreviewMetadata(lastMessageRow)
  return {
    clientId: lastMessageRow.clientId,
    senderId: lastMessageRow.sender,
    senderKind: lastMessageRow.senderKind,
    senderBotId: lastMessageRow.senderBotId,
    kind: lastMessageRow.kind,
    body: lastMessageRow.body,
    ...(metadata ? { metadata } : {}),
    createdAt: lastMessageRow.createdAt,
    serverSeq: lastMessageRow.serverSeq,
    state: projectMessageDeliveryState(lastMessageRow, conv, viewerAccountId)
  }
}

export function projectConversationView(
  conv: StoredConversationRow,
  unreadCount: number,
  lastMessageRow: StoredMessageRow | null,
  viewerAccountId: AccountId,
  botMembers: GroupBotMemberView[] = []
): DirectConversationView {
  return {
    id: conv.id,
    peerAccountId: conv.peerAccountId!,
    peerActive: conv.peerActive,
    ...(botMembers.length > 0 ? { botMembers } : {}),
    latestSequence: conv.lastSeq,
    deliveredSequence: conv.deliveredSeq,
    readSequence: conv.readSeq,
    peerDeliveredSequence: conv.peerDeliveredSeq,
    peerReadSequence: conv.peerReadSeq,
    readOutboxSequence: conv.readOutboxSeq,
    ...(conv.mutedUntil ? { mutedUntil: conv.mutedUntil } : {}),
    unreadCount,
    lastMessage: projectLastMessage(lastMessageRow, conv, viewerAccountId),
    updatedAt: conv.updatedAt
  }
}

export function projectGroupConversationView(
  conv: StoredConversationRow,
  unreadCount: number,
  lastMessageRow: StoredMessageRow | null,
  viewerAccountId: AccountId,
  members: GroupPersonMemberView[],
  botMembers: GroupBotMemberView[],
  needsYouCount = 0
): GroupConversationView {
  return {
    id: conv.id,
    kind: 'group',
    title: conv.groupTitle ?? 'Group',
    groupAvatarAsset: conv.groupAvatarAsset,
    origin: conv.origin,
    syncState: conv.syncState,
    folderWorkspaceId: conv.folderWorkspaceId,
    speakingMode: conv.speakingMode,
    closedAt: conv.closedAt,
    closedByAccountId: conv.closedByAccountId,
    members,
    botMembers,
    latestSequence: conv.lastSeq,
    deliveredSequence: conv.deliveredSeq,
    readSequence: conv.readSeq,
    ...(conv.mutedUntil ? { mutedUntil: conv.mutedUntil } : {}),
    unreadCount,
    needsYouCount,
    lastMessage: projectLastMessage(lastMessageRow, conv, viewerAccountId),
    sidebarOrder: conv.sidebarOrder,
    updatedAt: conv.updatedAt
  }
}
