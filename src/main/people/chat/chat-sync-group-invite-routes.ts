// Group invite link and join request routes for `chatSyncClient`.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import {
  createGroupInviteBody,
  isGroupInvitePendingApproval,
  parseConversationResponse,
  parseGroupInvitePreviewResponse,
  parseGroupInviteResponse,
  parseGroupInvitesListResponse,
  parseGroupJoinRequestResponse,
  parseGroupJoinRequestsResponse,
  updateGroupInviteBody,
  type ConversationSnapshot,
  type GroupInvitePreviewSnapshot,
  type GroupInviteSnapshot,
  type GroupJoinRequestSnapshot
} from '../../../shared/conversations/chat-wire'
import type { SyncAuth } from '../people-sync-client'
import type { ChatGroupHttpCall } from './chat-sync-group-routes'

const enc = encodeURIComponent
const conversationPath = (id: ConversationId) => `/v2/chat/conversations/${enc(id)}`

export function chatSyncGroupInviteRoutes(call: ChatGroupHttpCall) {
  return {
    createGroupInvite: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId } & Parameters<typeof createGroupInviteBody>[0]
    ): Promise<GroupInviteSnapshot> =>
      parseGroupInviteResponse(
        await call(
          auth,
          'POST',
          `${conversationPath(args.conversationId)}/invites`,
          createGroupInviteBody(args)
        )
      ),

    listGroupInvites: async (
      auth: SyncAuth,
      conversationId: ConversationId
    ): Promise<GroupInviteSnapshot[]> =>
      parseGroupInvitesListResponse(
        await call(auth, 'GET', `${conversationPath(conversationId)}/invites`)
      ),

    updateGroupInvite: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; inviteId: string } & Parameters<
        typeof updateGroupInviteBody
      >[0]
    ): Promise<GroupInviteSnapshot> =>
      parseGroupInviteResponse(
        await call(
          auth,
          'PATCH',
          `${conversationPath(args.conversationId)}/invites/${enc(args.inviteId)}`,
          updateGroupInviteBody(args)
        )
      ),

    revokeGroupInvite: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; inviteId: string }
    ): Promise<GroupInviteSnapshot> =>
      parseGroupInviteResponse(
        await call(
          auth,
          'DELETE',
          `${conversationPath(args.conversationId)}/invites/${enc(args.inviteId)}`
        )
      ),

    previewGroupInvite: async (
      auth: SyncAuth,
      token: string
    ): Promise<GroupInvitePreviewSnapshot> =>
      parseGroupInvitePreviewResponse(await call(auth, 'GET', `/v2/chat/invites/${enc(token)}`)),

    /** Null when an admin has to let this account in first. */
    acceptGroupInvite: async (
      auth: SyncAuth,
      token: string
    ): Promise<ConversationSnapshot | null> => {
      const answer = await call(auth, 'POST', `/v2/chat/invites/${enc(token)}/accept`)
      return isGroupInvitePendingApproval(answer) ? null : parseConversationResponse(answer)
    },

    listGroupJoinRequests: async (
      auth: SyncAuth,
      conversationId: ConversationId
    ): Promise<GroupJoinRequestSnapshot[]> =>
      parseGroupJoinRequestsResponse(
        await call(auth, 'GET', `${conversationPath(conversationId)}/join-requests`)
      ),

    decideGroupJoinRequest: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; requestId: string; decision: 'approve' | 'decline' }
    ): Promise<GroupJoinRequestSnapshot> =>
      parseGroupJoinRequestResponse(
        await call(
          auth,
          'POST',
          `${conversationPath(args.conversationId)}/join-requests/${enc(args.requestId)}/${args.decision}`
        )
      )
  }
}
