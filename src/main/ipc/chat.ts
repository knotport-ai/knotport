import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
// Window IPC for direct 1:1 and unified group People messaging: snapshot + change broadcasts,
// lazy open, paged history, durable outbox send/retry/discard, monotonic read cursor advancement,
// and unified group lifecycle mutations.
import { ipcMain } from 'electron'
import { sendToTrustedUIRenderer } from './ui'
import { z } from 'zod'
import { AccountIdSchema } from '../../shared/conversations/people'
import {
  BotIdSchema,
  CHAT_CHANGED_CHANNEL,
  CHAT_IPC_CHANNELS,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ConversationMuteArgsSchema,
  ServerMessageIdSchema,
  UuidStringSchema,
  type ChatChangedEvent
} from '../../shared/conversations/chat-view'
import { registerChatDelegationHandlers } from './chat-delegations'
import {
  BotMemberSpeakingModeWire,
  BotMentionableByWire,
  GroupSpeakingModeWire
} from '../../shared/conversations/group-wire'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { ensureAccountConversationScope } from '../conversations/conversation-scope'
import type { ChatService } from '../people/chat/chat-service'
import { CHAT_OFF_RESULT } from '../people/chat/chat-session-runner'

const RefreshDirectoryArgs = lazyZodSchema(() =>
  z.strictObject({ expectedAccountId: AccountIdSchema, manual: z.boolean() })
)
const RebindBotsArgs = lazyZodSchema(() =>
  z.strictObject({ expectedAccountId: AccountIdSchema, replaceUnreadableKey: z.boolean() })
)
const OpenArgs = lazyZodSchema(() =>
  z.object({ person: AccountIdSchema, expectedAccountId: AccountIdSchema.optional() })
)
const HistoryArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    beforeSequence: z.number().int().positive().nullable().optional(),
    limit: z.number().int().min(1).max(200).optional()
  })
)
const CancelAgentRunArgs = lazyZodSchema(() =>
  z.strictObject({ conversationId: ConversationIdSchema, runId: UuidStringSchema })
)
const MentionArgWire = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('person'),
      accountId: AccountIdSchema,
      label: z.string().min(1).max(120).optional()
    }),
    z.object({
      kind: z.literal('bot'),
      botId: BotIdSchema,
      label: z.string().min(1).max(120).optional()
    })
  ])
)
const SendArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    clientId: ClientMessageIdSchema,
    text: z.string().max(65_536),
    mentions: z.array(MentionArgWire).optional(),
    metadata: z.record(z.string(), z.unknown()).optional()
  })
)
const RetryArgs = lazyZodSchema(() =>
  z.object({
    clientId: ClientMessageIdSchema,
    withoutBotIds: z.array(BotIdSchema).max(64).optional()
  })
)
const ClientMessageArgs = lazyZodSchema(() => z.object({ clientId: ClientMessageIdSchema }))
const EditMessageArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    messageId: ServerMessageIdSchema,
    expectedVersion: z.number().int().min(1),
    body: z.string().trim().min(1).max(32768),
    clientOperationId: z.string().uuid()
  })
)
const DeleteMessageArgs = lazyZodSchema(() =>
  z.object({ conversationId: ConversationIdSchema, messageId: ServerMessageIdSchema })
)
const MarkReadArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    sequence: z.number().int().min(0)
  })
)
const CreateGroupArgs = lazyZodSchema(() =>
  z.object({
    title: z.string().trim().min(1).max(80),
    speakingMode: GroupSpeakingModeWire.optional(),
    memberAccountIds: z.array(AccountIdSchema).optional(),
    botMembers: z
      .array(
        z.object({
          botId: BotIdSchema,
          displayName: z.string().min(1).max(120),
          agentKind: z.string().min(1),
          avatarSeed: z.string().optional(),
          mentionableBy: BotMentionableByWire.optional(),
          speakingMode: BotMemberSpeakingModeWire.optional()
        })
      )
      .optional(),
    folderWorkspaceId: z.string().nullable().optional()
  })
)
const UpdateGroupArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    title: z.string().trim().min(1).max(80).optional(),
    speakingMode: GroupSpeakingModeWire.optional(),
    groupAvatarAsset: z.string().nullable().optional()
  })
)
const AddGroupMembersArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    memberAccountIds: z.array(AccountIdSchema).min(1)
  })
)
const RemoveGroupMemberArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    accountId: z.union([AccountIdSchema, z.literal('me')])
  })
)
const ConversationIdArgs = lazyZodSchema(() => z.object({ conversationId: ConversationIdSchema }))
const TransferGroupOwnerArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    accountId: AccountIdSchema,
    role: z.enum(['owner', 'admin', 'member']).optional()
  })
)
const CreateGroupInviteArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    expiresInSeconds: z.number().int().min(60).max(2_592_000).optional(),
    maxUses: z.number().int().min(1).max(10_000).optional()
  })
)
const RevokeGroupInviteArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    inviteId: z.string().min(1)
  })
)
const TokenArgs = lazyZodSchema(() => z.object({ token: z.string().min(1) }))
const GroupBotArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    botId: BotIdSchema,
    mentionableBy: BotMentionableByWire.optional(),
    speakingMode: BotMemberSpeakingModeWire.optional()
  })
)
const RequestGroupBotArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    targetAccountId: AccountIdSchema
  })
)
const ListReadersArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    messageId: ServerMessageIdSchema,
    limit: z.number().int().min(1).max(200).optional()
  })
)
const EnsureScopeArgs = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    kind: z.enum(['people', 'group']),
    scopeId: z.string().trim().min(1).max(200),
    title: z.string().max(200).optional()
  })
)

export function broadcastChatChanged(event: ChatChangedEvent): void {
  sendToTrustedUIRenderer(CHAT_CHANGED_CHANNEL, event)
}

export function registerChatHandlers(chat: ChatService, ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle(CHAT_IPC_CHANNELS.snapshot, () => chat.snapshotAsync())
  ipc.handle(CHAT_IPC_CHANNELS.refreshBotDirectory, (_event, raw: unknown) => {
    const { expectedAccountId, manual } = RefreshDirectoryArgs.parse(raw)
    return chat.refreshBotDirectory(expectedAccountId, manual)
  })
  ipc.handle(CHAT_IPC_CHANNELS.rebindBots, (_event, raw: unknown) => {
    const { expectedAccountId, replaceUnreadableKey } = RebindBotsArgs.parse(raw)
    return chat.rebindBots(expectedAccountId, replaceUnreadableKey)
  })
  ipc.handle(CHAT_IPC_CHANNELS.open, (_event, raw: unknown) => {
    const { person, expectedAccountId } = OpenArgs.parse(raw)
    if (expectedAccountId) {
      const snapshot = chat.snapshot()
      if (snapshot.status !== 'ready' || snapshot.accountId !== expectedAccountId) {
        return CHAT_OFF_RESULT
      }
    }
    return chat.open(person)
  })
  ipc.handle(CHAT_IPC_CHANNELS.history, (_event, raw: unknown) => {
    const { conversationId, beforeSequence, limit } = HistoryArgs.parse(raw)
    return chat.history(conversationId, { beforeSequence, limit })
  })
  ipc.handle(CHAT_IPC_CHANNELS.groupHistory, (_event, raw: unknown) => {
    const { conversationId, beforeSequence, limit } = HistoryArgs.parse(raw)
    return chat.groups.groupHistory(conversationId, { beforeSequence, limit })
  })
  ipc.handle(CHAT_IPC_CHANNELS.send, (_event, raw: unknown) => chat.send(SendArgs.parse(raw)))
  ipc.handle(CHAT_IPC_CHANNELS.retry, (_event, raw: unknown) => chat.retry(RetryArgs.parse(raw)))
  ipc.handle(CHAT_IPC_CHANNELS.discard, (_event, raw: unknown) =>
    chat.discard(ClientMessageArgs.parse(raw).clientId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.editMessage, (_event, raw: unknown) =>
    chat.editMessage(EditMessageArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.deleteMessage, (_event, raw: unknown) =>
    chat.deleteMessage(DeleteMessageArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.markRead, (_event, raw: unknown) => {
    const { conversationId, sequence } = MarkReadArgs.parse(raw)
    return chat.markRead(conversationId, sequence)
  })
  ipc.handle(CHAT_IPC_CHANNELS.cancelAgentRun, (_event, raw: unknown) =>
    chat.runControl.cancel(CancelAgentRunArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.createGroup, (_event, raw: unknown) =>
    chat.groups.createGroup(CreateGroupArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.updateGroup, (_event, raw: unknown) =>
    chat.groups.updateGroup(UpdateGroupArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.setConversationMuted, (_event, raw: unknown) =>
    chat.groups.setConversationMuted(ConversationMuteArgsSchema.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.addGroupMembers, (_event, raw: unknown) =>
    chat.groups.addGroupMembers(AddGroupMembersArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.removeGroupMember, (_event, raw: unknown) =>
    chat.groups.removeGroupMember(RemoveGroupMemberArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.leaveGroup, (_event, raw: unknown) =>
    chat.groups.leaveGroup(ConversationIdArgs.parse(raw).conversationId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.transferGroupOwner, (_event, raw: unknown) =>
    chat.groups.transferGroupOwner(TransferGroupOwnerArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.closeGroup, (_event, raw: unknown) =>
    chat.groups.closeGroup(ConversationIdArgs.parse(raw).conversationId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.createGroupInvite, (_event, raw: unknown) =>
    chat.groups.createGroupInvite(CreateGroupInviteArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.listGroupInvites, (_event, raw: unknown) =>
    chat.groups.listGroupInvites(ConversationIdArgs.parse(raw).conversationId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.revokeGroupInvite, (_event, raw: unknown) =>
    chat.groups.revokeGroupInvite(RevokeGroupInviteArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.previewGroupInvite, (_event, raw: unknown) =>
    chat.groups.previewGroupInvite(TokenArgs.parse(raw).token)
  )
  ipc.handle(CHAT_IPC_CHANNELS.acceptGroupInvite, (_event, raw: unknown) =>
    chat.groups.acceptGroupInvite(TokenArgs.parse(raw).token)
  )
  ipc.handle(CHAT_IPC_CHANNELS.inviteGroupBot, (_event, raw: unknown) =>
    chat.groups.inviteGroupBot(GroupBotArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.updateGroupBot, (_event, raw: unknown) =>
    chat.groups.updateGroupBot(GroupBotArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.removeGroupBot, (_event, raw: unknown) => {
    const { conversationId, botId } = GroupBotArgs.parse(raw)
    return chat.groups.removeGroupBot({ conversationId, botId })
  })
  ipc.handle(CHAT_IPC_CHANNELS.requestGroupBot, (_event, raw: unknown) =>
    chat.groups.requestGroupBot(RequestGroupBotArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.listMessageReaders, (_event, raw: unknown) =>
    chat.groups.listMessageReaders(ListReadersArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.ensureScope, (_event, raw: unknown) => {
    const { accountId, ...scope } = EnsureScopeArgs.parse(raw)
    const snapshot = chat.snapshot()
    if (snapshot.status !== 'ready' || snapshot.accountId !== accountId) {
      throw new Error('The People account changed. Open the conversation again.')
    }
    return ensureAccountConversationScope(accountId, scope)
  })
  registerChatDelegationHandlers(chat, ipc)
}
