// A group's invite links and the people who asked to join through one.
import type { ConversationId, GroupConversationView } from './chat-view'
import type { AccountId } from './people'

export type GroupInviteView = {
  inviteId: string
  conversationId: ConversationId
  /** The link to share. Only the answer that creates it is sure to have one. */
  url: string | null
  /** The start of the link's token, to tell links apart. */
  tokenHint: string | null
  createdByAccountId: AccountId
  expiresAt: string | null
  maxUses: number | null
  useCount: number
  revokedAt: string | null
  createdAt: string
  /** Whether people see the group's name before they join. */
  showNameInPreview: boolean
  requiresApproval: boolean
}

export type GroupInviteAcceptance =
  | { status: 'joined'; conversation: GroupConversationView }
  | { status: 'pending_approval' }

/** Someone who opened a link that asks an admin first. */
export type GroupJoinRequestView = {
  requestId: string
  conversationId: ConversationId
  accountId: AccountId
  name: string
  handle: string | null
  avatarUrl: string | null
  createdAt: string
}

export type GroupJoinRequestsChangedEvent = {
  conversationId: ConversationId
  /** Someone asked, rather than an admin having answered. */
  arrived: boolean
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
