import type {
  ChatResult,
  ConversationId,
  GroupInviteAcceptance,
  GroupInvitePreviewView,
  GroupInviteView,
  GroupJoinRequestsChangedEvent,
  GroupJoinRequestView
} from '../../../shared/conversations/chat-view'

/** A group's invite links and join requests, for its owner and admins, and joining through a link. */
export type GroupInviteChatApi = {
  createGroupInvite: (args: {
    conversationId: ConversationId
    expiresInSeconds?: number
    maxUses?: number
    showNameInPreview?: boolean
    requiresApproval?: boolean
  }) => Promise<ChatResult<GroupInviteView>>
  listGroupInvites: (args: {
    conversationId: ConversationId
  }) => Promise<ChatResult<GroupInviteView[]>>
  updateGroupInvite: (args: {
    conversationId: ConversationId
    inviteId: string
    showNameInPreview?: boolean
    requiresApproval?: boolean
  }) => Promise<ChatResult<GroupInviteView>>
  listGroupJoinRequests: (args: {
    conversationId: ConversationId
  }) => Promise<ChatResult<GroupJoinRequestView[]>>
  decideGroupJoinRequest: (args: {
    conversationId: ConversationId
    requestId: string
    decision: 'approve' | 'decline'
  }) => Promise<ChatResult<void>>
  onJoinRequestsChanged: (callback: (event: GroupJoinRequestsChangedEvent) => void) => () => void
  revokeGroupInvite: (args: {
    conversationId: ConversationId
    inviteId: string
  }) => Promise<ChatResult<GroupInviteView>>
  previewGroupInvite: (args: { token: string }) => Promise<ChatResult<GroupInvitePreviewView>>
  acceptGroupInvite: (args: { token: string }) => Promise<ChatResult<GroupInviteAcceptance>>
}
