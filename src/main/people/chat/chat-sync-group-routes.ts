// Group & Bot membership HTTP route methods for `chatSyncClient` (`docs/api-phase4.md`).
import type { AccountId } from '../../../shared/conversations/people'
import type {
  BotId,
  ClientMessageId,
  ConversationId
} from '../../../shared/conversations/chat-view'
import {
  addGroupMembersBody,
  createGroupConversationBody,
  createGroupInviteBody,
  importGroupHistoryBody,
  inviteGroupBotBody,
  parseConversationResponse,
  parseGroupBotMutationResponse,
  parseGroupBotsListResponse,
  parseGroupInvitePreviewResponse,
  parseGroupInviteResponse,
  parseGroupInvitesListResponse,
  parseImportGroupHistoryResponse,
  parseRemoveGroupMemberResponse,
  transferGroupOwnerBody,
  updateGroupBotBody,
  updateGroupConversationBody,
  type BotMemberSnapshot,
  type BotMemberSpeakingMode,
  type BotMentionableBy,
  type ConversationSnapshot,
  type GroupBotMemberInput,
  type GroupBotMutationResponse,
  type GroupInvitePreviewSnapshot,
  type GroupInviteSnapshot,
  type GroupSpeakingMode,
  type ImportGroupHistoryResponse,
  type RemoveGroupMemberResponse
} from '../../../shared/conversations/chat-wire'
import type { SyncAuth } from '../people-sync-client'

type HttpCall = (
  auth: SyncAuth,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
) => Promise<unknown>

const enc = encodeURIComponent

export function chatSyncGroupRoutes(call: HttpCall) {
  return {
    createGroupConversation: async (
      auth: SyncAuth,
      args: {
        clientOperationId: string
        conversationId?: ConversationId
        groupTitle: string
        groupAvatarAsset?: string | null
        speakingMode?: GroupSpeakingMode
        origin?: 'native' | 'imported'
        expectHistoryImport?: boolean
        memberAccountIds?: readonly AccountId[]
        botMembers?: readonly GroupBotMemberInput[]
      }
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(auth, 'POST', '/v2/chat/conversations', createGroupConversationBody(args))
      ),

    createGroupConversationRaw: async (
      auth: SyncAuth,
      payload: Record<string, unknown>
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(await call(auth, 'POST', '/v2/chat/conversations', payload)),

    getConversation: async (
      auth: SyncAuth,
      conversationId: ConversationId
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(auth, 'GET', `/v2/chat/conversations/${enc(conversationId)}`)
      ),

    updateGroupConversation: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId: string
        groupTitle?: string
        speakingMode?: GroupSpeakingMode
        groupAvatarAsset?: string | null
      }
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(
          auth,
          'PATCH',
          `/v2/chat/conversations/${enc(args.conversationId)}`,
          updateGroupConversationBody(args)
        )
      ),

    importGroupHistory: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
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
      }
    ): Promise<ImportGroupHistoryResponse> =>
      parseImportGroupHistoryResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/import-history`,
          importGroupHistoryBody(args)
        )
      ),

    addGroupMembers: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId: string
        memberAccountIds: readonly AccountId[]
      }
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(
          auth,
          'PUT',
          `/v2/chat/conversations/${enc(args.conversationId)}/members`,
          addGroupMembersBody(args.clientOperationId, args.memberAccountIds)
        )
      ),

    removeGroupMember: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        accountId: AccountId | 'me'
        clientOperationId?: string
      }
    ): Promise<RemoveGroupMemberResponse> =>
      parseRemoveGroupMemberResponse(
        await call(
          auth,
          'DELETE',
          `/v2/chat/conversations/${enc(args.conversationId)}/members/${enc(args.accountId)}`,
          args.clientOperationId ? { client_operation_id: args.clientOperationId } : undefined
        )
      ),

    transferGroupOwner: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId: string
        accountId: AccountId
        role?: 'owner' | 'admin' | 'member'
      }
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(
          auth,
          'PUT',
          `/v2/chat/conversations/${enc(args.conversationId)}/owner`,
          transferGroupOwnerBody(args)
        )
      ),

    closeGroup: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; clientOperationId?: string }
    ): Promise<ConversationSnapshot> =>
      parseConversationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/close`,
          args.clientOperationId ? { client_operation_id: args.clientOperationId } : undefined
        )
      ),

    createGroupInvite: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId?: string
        expiresInSeconds?: number
        maxUses?: number
      }
    ): Promise<GroupInviteSnapshot> =>
      parseGroupInviteResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/invites`,
          createGroupInviteBody(args)
        )
      ),

    listGroupInvites: async (
      auth: SyncAuth,
      conversationId: ConversationId
    ): Promise<GroupInviteSnapshot[]> =>
      parseGroupInvitesListResponse(
        await call(auth, 'GET', `/v2/chat/conversations/${enc(conversationId)}/invites`)
      ),

    revokeGroupInvite: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; inviteId: string }
    ): Promise<GroupInviteSnapshot> =>
      parseGroupInviteResponse(
        await call(
          auth,
          'DELETE',
          `/v2/chat/conversations/${enc(args.conversationId)}/invites/${enc(args.inviteId)}`
        )
      ),

    previewGroupInvite: async (
      auth: SyncAuth,
      token: string
    ): Promise<GroupInvitePreviewSnapshot> =>
      parseGroupInvitePreviewResponse(await call(auth, 'GET', `/v2/chat/invites/${enc(token)}`)),

    acceptGroupInvite: async (auth: SyncAuth, token: string): Promise<ConversationSnapshot> =>
      parseConversationResponse(await call(auth, 'POST', `/v2/chat/invites/${enc(token)}/accept`)),

    listGroupBots: async (
      auth: SyncAuth,
      conversationId: ConversationId
    ): Promise<BotMemberSnapshot[]> =>
      parseGroupBotsListResponse(
        await call(auth, 'GET', `/v2/chat/conversations/${enc(conversationId)}/bots`)
      ),

    inviteGroupBot: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId?: string
        botId: BotId
        mentionableBy?: BotMentionableBy
        speakingMode?: BotMemberSpeakingMode
      }
    ): Promise<GroupBotMutationResponse> =>
      parseGroupBotMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/bots`,
          inviteGroupBotBody(args)
        )
      ),

    updateGroupBot: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        botId: BotId
        clientOperationId?: string
        mentionableBy?: BotMentionableBy
        speakingMode?: BotMemberSpeakingMode
      }
    ): Promise<GroupBotMutationResponse> =>
      parseGroupBotMutationResponse(
        await call(
          auth,
          'PATCH',
          `/v2/chat/conversations/${enc(args.conversationId)}/bots/${enc(args.botId)}`,
          updateGroupBotBody(args)
        )
      ),

    removeGroupBot: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; botId: BotId }
    ): Promise<GroupBotMutationResponse> =>
      parseGroupBotMutationResponse(
        await call(
          auth,
          'DELETE',
          `/v2/chat/conversations/${enc(args.conversationId)}/bots/${enc(args.botId)}`
        )
      ),

    requestGroupBot: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        targetAccountId: AccountId
        clientOperationId: string
      }
    ): Promise<void> => {
      await call(auth, 'POST', `/v2/chat/conversations/${enc(args.conversationId)}/bot-requests`, {
        client_operation_id: args.clientOperationId,
        target_account_id: args.targetAccountId
      })
    }
  }
}
