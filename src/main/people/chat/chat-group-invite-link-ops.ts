// A group's invite links, and the people who asked to join through one that asks an admin first.
import { randomUUID } from 'node:crypto'
import type {
  ChatResult,
  ConversationId,
  GroupInviteAcceptance,
  GroupInvitePreviewView,
  GroupInviteView,
  GroupJoinRequestView
} from '../../../shared/conversations/chat-view'
import type {
  GroupInvitePreviewSnapshot,
  GroupInviteSnapshot,
  GroupJoinRequestSnapshot
} from '../../../shared/conversations/chat-wire'
import { inviteWebUrl, isInviteToken } from '../../../shared/invites/invite-link'
import { readCurrentConversationOp } from './chat-current-conversation-op'
import { callChatApi } from './chat-session-runner'
import type { GroupServiceContext } from './chat-group-service-ops'

const TOKEN_HINT_LENGTH = 6

function toInviteView(s: GroupInviteSnapshot): GroupInviteView {
  return {
    inviteId: s.invite_id,
    conversationId: s.conversation_id,
    // Built here, so what gets copied is always the website's address.
    url: s.token && isInviteToken(s.token) ? inviteWebUrl(s.token) : null,
    tokenHint: s.token_hint ?? s.token?.slice(0, TOKEN_HINT_LENGTH) ?? null,
    createdByAccountId: s.created_by_account_id,
    expiresAt: s.expires_at,
    maxUses: s.max_uses,
    useCount: s.use_count,
    revokedAt: s.revoked_at,
    createdAt: s.created_at,
    showNameInPreview: s.show_name_in_preview,
    requiresApproval: s.requires_approval
  }
}

function toInvitePreviewView(s: GroupInvitePreviewSnapshot): GroupInvitePreviewView {
  return {
    inviteId: s.invite_id,
    conversationId: s.conversation_id,
    groupTitle: s.group_title,
    groupAvatarAsset: s.group_avatar_asset ?? null,
    memberCount: s.member_count,
    botCount: s.bot_count ?? 0,
    expiresAt: s.expires_at ?? null,
    revokedAt: s.revoked_at ?? null
  }
}

function toJoinRequestView(s: GroupJoinRequestSnapshot): GroupJoinRequestView {
  return {
    requestId: s.request_id,
    conversationId: s.conversation_id,
    accountId: s.account_id,
    name: s.display_name.trim() || s.handle || s.account_id,
    handle: s.handle ?? null,
    avatarUrl: s.avatar_url ?? null,
    createdAt: s.created_at
  }
}

export async function createGroupInviteOp(
  ctx: GroupServiceContext,
  args: {
    conversationId: ConversationId
    expiresInSeconds?: number
    maxUses?: number
    showNameInPreview?: boolean
    requiresApproval?: boolean
  }
): Promise<ChatResult<GroupInviteView>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.createGroupInvite(auth, { ...args, clientOperationId: randomUUID() })
  )
  return res.ok ? { ok: true, value: toInviteView(res.value) } : res
}

export async function listGroupInvitesOp(
  ctx: GroupServiceContext,
  conversationId: ConversationId
): Promise<ChatResult<GroupInviteView[]>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.listGroupInvites(auth, conversationId)
  )
  return res.ok ? { ok: true, value: res.value.map(toInviteView) } : res
}

export async function updateGroupInviteOp(
  ctx: GroupServiceContext,
  args: {
    conversationId: ConversationId
    inviteId: string
    showNameInPreview?: boolean
    requiresApproval?: boolean
  }
): Promise<ChatResult<GroupInviteView>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.updateGroupInvite(auth, args)
  )
  return res.ok ? { ok: true, value: toInviteView(res.value) } : res
}

export async function revokeGroupInviteOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; inviteId: string }
): Promise<ChatResult<GroupInviteView>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.revokeGroupInvite(auth, args)
  )
  return res.ok ? { ok: true, value: toInviteView(res.value) } : res
}

export async function previewGroupInviteOp(
  ctx: GroupServiceContext,
  token: string
): Promise<ChatResult<GroupInvitePreviewView>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.previewGroupInvite(auth, token)
  )
  return res.ok ? { ok: true, value: toInvitePreviewView(res.value) } : res
}

export async function acceptGroupInviteOp(
  ctx: GroupServiceContext,
  token: string
): Promise<ChatResult<GroupInviteAcceptance>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.acceptGroupInvite(auth, token)
  )
  if (!res.ok) {
    return res
  }
  if (!res.value) {
    return { ok: true, value: { status: 'pending_approval' } }
  }
  // As it is now: a removal can have arrived before this answer.
  const read = await readCurrentConversationOp(ctx, { conversationId: res.value.id })
  if (!read.ok) {
    return read
  }
  const conversation = ctx.session.store.getGroupView(res.value.id)
  return conversation
    ? { ok: true, value: { status: 'joined', conversation } }
    : { ok: false, error: { kind: 'not-found' } }
}

export async function listGroupJoinRequestsOp(
  ctx: GroupServiceContext,
  conversationId: ConversationId
): Promise<ChatResult<GroupJoinRequestView[]>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.listGroupJoinRequests(auth, conversationId)
  )
  return res.ok
    ? {
        ok: true,
        value: res.value.filter((request) => request.status === 'pending').map(toJoinRequestView)
      }
    : res
}

export async function decideGroupJoinRequestOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; requestId: string; decision: 'approve' | 'decline' }
): Promise<ChatResult<void>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.decideGroupJoinRequest(auth, args)
  )
  return res.ok ? { ok: true, value: undefined } : res
}
