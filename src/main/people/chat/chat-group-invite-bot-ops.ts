// Explicit Bot membership, group history, and message readers operations, and the group facade.
import { randomUUID } from 'node:crypto'
import type { AccountId } from '../../../shared/conversations/people'
import type {
  BotId,
  BotMemberSpeakingModeView,
  BotMentionableByView,
  ChatResult,
  ConversationId,
  GroupConversationView,
  GroupHistoryPage,
  MessageReaderView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import { readCurrentConversationOp } from './chat-current-conversation-op'
import {
  acceptGroupInviteOp,
  createGroupInviteOp,
  decideGroupJoinRequestOp,
  listGroupInvitesOp,
  listGroupJoinRequestsOp,
  previewGroupInviteOp,
  revokeGroupInviteOp,
  updateGroupInviteOp
} from './chat-group-invite-link-ops'
import { loadHistoryPageLocalFirst } from './chat-local-first-ops'
import { setConversationMutedOp } from './chat-preference-ops'
import { callChatApi, CHAT_OFF_RESULT } from './chat-session-runner'
import type {
  addGroupMembersOp,
  closeGroupOp,
  createGroupOp,
  GroupServiceContext,
  removeGroupMemberOp,
  transferGroupOwnerOp,
  updateGroupOp
} from './chat-group-service-ops'

export async function mutateGroupBotOp(
  ctx: GroupServiceContext,
  action:
    | {
        kind: 'invite' | 'update'
        conversationId: ConversationId
        botId: BotId
        mentionableBy?: BotMentionableByView
        speakingMode?: BotMemberSpeakingModeView
      }
    | { kind: 'remove'; conversationId: ConversationId; botId: BotId }
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb } = ctx
  if (action.kind === 'update' && action.mentionableBy !== undefined) {
    const direct = s.store.getConversationView(action.conversationId)
    if (direct) {
      const bot = direct.botMembers?.find((member) => member.botId === action.botId)
      if (!bot || bot.membershipState !== 'active' || bot.ownerAccountId !== s.accountId) {
        return { ok: false, error: { kind: 'refused', reason: 'bot-ownership-forbidden' } }
      }
      if (
        action.mentionableBy === 'members' &&
        (!direct.peerActive || bot.accessScope !== 'participant_conversations')
      ) {
        return { ok: false, error: { kind: 'refused', reason: 'forbidden' } }
      }
    } else if (!s.store.getGroupView(action.conversationId)) {
      return { ok: false, error: { kind: 'not-found' } }
    }
  }
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    action.kind === 'invite'
      ? client.inviteGroupBot(auth, {
          conversationId: action.conversationId,
          clientOperationId: randomUUID(),
          botId: action.botId,
          mentionableBy: action.mentionableBy,
          speakingMode: action.speakingMode
        })
      : action.kind === 'update'
        ? client.updateGroupBot(auth, {
            conversationId: action.conversationId,
            botId: action.botId,
            clientOperationId: randomUUID(),
            mentionableBy: action.mentionableBy,
            speakingMode: action.speakingMode
          })
        : client.removeGroupBot(auth, {
            conversationId: action.conversationId,
            botId: action.botId
          })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  const view =
    res.value.conversation.kind === 'direct'
      ? ((await s.store.upsertConversation(res.value.conversation)) as GroupConversationView | null)
      : await s.store.upsertGroupConversation(res.value.conversation)
  if (!view) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  cb.emit([view.id])
  return { ok: true, value: view }
}

export function groupHistoryOp(
  ctx: GroupServiceContext,
  conversationId: ConversationId,
  options: { beforeSequence?: number | null; limit?: number } = {}
): Promise<ChatResult<GroupHistoryPage>> {
  return loadHistoryPageLocalFirst(ctx, conversationId, options, () =>
    ctx.session.store.readGroupHistoryPage(conversationId, options)
  )
}

export async function listMessageReadersOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; messageId: ServerMessageId; limit?: number }
): Promise<ChatResult<{ total: number; readers: MessageReaderView[] }>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.listReaders(auth, args)
  )
  return res.ok
    ? {
        ok: true,
        value: {
          total: res.value.total,
          readers: res.value.readers.map((r) => ({ accountId: r.account_id, readAt: r.read_at }))
        }
      }
    : res
}

export async function requestGroupBotOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; targetAccountId: AccountId }
): Promise<ChatResult<void>> {
  const res = await callChatApi(ctx.session, ctx.withAuth, ctx.cb, (auth) =>
    ctx.client.requestGroupBot(auth, {
      conversationId: args.conversationId,
      targetAccountId: args.targetAccountId,
      clientOperationId: randomUUID()
    })
  )
  return res.ok ? { ok: true, value: undefined } : res
}

export function createChatGroupFacade(
  withCtx: <T>(
    work: (ctx: GroupServiceContext) => Promise<ChatResult<T>>
  ) => Promise<ChatResult<T>>,
  core: {
    createGroupOp: typeof createGroupOp
    updateGroupOp: typeof updateGroupOp
    addGroupMembersOp: typeof addGroupMembersOp
    removeGroupMemberOp: typeof removeGroupMemberOp
    transferGroupOwnerOp: typeof transferGroupOwnerOp
    closeGroupOp: typeof closeGroupOp
  }
) {
  return {
    createGroup: (a: Parameters<typeof core.createGroupOp>[1]) =>
      withCtx((c) => core.createGroupOp(c, a)),
    updateGroup: (a: Parameters<typeof core.updateGroupOp>[1]) =>
      withCtx((c) => core.updateGroupOp(c, a)),
    setConversationMuted: (a: Parameters<typeof setConversationMutedOp>[1]) =>
      withCtx((c) => setConversationMutedOp(c, a)),
    addGroupMembers: (a: Parameters<typeof core.addGroupMembersOp>[1]) =>
      withCtx((c) => core.addGroupMembersOp(c, a)),
    removeGroupMember: (a: Parameters<typeof core.removeGroupMemberOp>[1]) =>
      withCtx((c) => core.removeGroupMemberOp(c, a)),
    leaveGroup: (conversationId: ConversationId) =>
      withCtx((c) => core.removeGroupMemberOp(c, { conversationId, accountId: 'me' })),
    transferGroupOwner: (a: Parameters<typeof core.transferGroupOwnerOp>[1]) =>
      withCtx((c) => core.transferGroupOwnerOp(c, a)),
    closeGroup: (id: ConversationId) => withCtx((c) => core.closeGroupOp(c, id)),
    createGroupInvite: (a: Parameters<typeof createGroupInviteOp>[1]) =>
      withCtx((c) => createGroupInviteOp(c, a)),
    listGroupInvites: (id: ConversationId) => withCtx((c) => listGroupInvitesOp(c, id)),
    revokeGroupInvite: (a: Parameters<typeof revokeGroupInviteOp>[1]) =>
      withCtx((c) => revokeGroupInviteOp(c, a)),
    previewGroupInvite: (token: string) => withCtx((c) => previewGroupInviteOp(c, token)),
    acceptGroupInvite: (token: string) => withCtx((c) => acceptGroupInviteOp(c, token)),
    updateGroupInvite: (a: Parameters<typeof updateGroupInviteOp>[1]) =>
      withCtx((c) => updateGroupInviteOp(c, a)),
    listGroupJoinRequests: (id: ConversationId) => withCtx((c) => listGroupJoinRequestsOp(c, id)),
    decideGroupJoinRequest: (a: Parameters<typeof decideGroupJoinRequestOp>[1]) =>
      withCtx((c) => decideGroupJoinRequestOp(c, a)),
    /** A group joined through another route; the chat list shows it before the next sync. */
    readCurrent: (a: Parameters<typeof readCurrentConversationOp>[1]) =>
      withCtx((c) => readCurrentConversationOp(c, a)),
    inviteGroupBot: (a: {
      conversationId: ConversationId
      botId: BotId
      mentionableBy?: BotMentionableByView
      speakingMode?: BotMemberSpeakingModeView
    }) => withCtx((c) => mutateGroupBotOp(c, { kind: 'invite', ...a })),
    updateGroupBot: (a: {
      conversationId: ConversationId
      botId: BotId
      mentionableBy?: BotMentionableByView
      speakingMode?: BotMemberSpeakingModeView
    }) => withCtx((c) => mutateGroupBotOp(c, { kind: 'update', ...a })),
    removeGroupBot: (a: { conversationId: ConversationId; botId: BotId }) =>
      withCtx((c) => mutateGroupBotOp(c, { kind: 'remove', ...a })),
    requestGroupBot: (a: { conversationId: ConversationId; targetAccountId: AccountId }) =>
      withCtx((c) => requestGroupBotOp(c, a)),
    groupHistory: (id: ConversationId, opts?: { beforeSequence?: number | null; limit?: number }) =>
      withCtx((c) => groupHistoryOp(c, id, opts)),
    listMessageReaders: (a: Parameters<typeof listMessageReadersOp>[1]) =>
      withCtx((c) => listMessageReadersOp(c, a))
  }
}
