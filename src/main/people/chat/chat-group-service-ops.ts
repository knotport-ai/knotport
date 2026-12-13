// Core unified group lifecycle operations: create (online or offline pending_create), update,
// add/remove/leave members, transfer owner, and close.
import { randomUUID } from 'node:crypto'
import type { AccountId } from '../../../shared/conversations/people'
import {
  ConversationIdSchema,
  type BotId,
  type BotMemberSpeakingModeView,
  type BotMentionableByView,
  type ChatResult,
  type ConversationId,
  type GroupConversationView,
  type GroupSpeakingModeView
} from '../../../shared/conversations/chat-view'
import { createGroupConversationBody } from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import type { ChatSyncClient } from './chat-sync-client'

export type GroupServiceContext = {
  session: ActiveChatSession
  client: ChatSyncClient
  withAuth: WithSyncAuth
  cb: ChatSessionRunnerCallbacks
  now: () => number
}

export async function createGroupOp(
  ctx: GroupServiceContext,
  args: {
    title: string
    speakingMode?: GroupSpeakingModeView
    memberAccountIds?: readonly AccountId[]
    botMembers?: readonly {
      botId: BotId
      displayName: string
      agentKind: string
      avatarSeed?: string
      mentionableBy?: BotMentionableByView
      speakingMode?: BotMemberSpeakingModeView
    }[]
    folderWorkspaceId?: string | null
  }
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb, now } = ctx
  const title = args.title.trim()
  if (!title) {
    return { ok: false, error: { kind: 'refused', reason: 'empty' } }
  }
  await s.store.ready()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }

  const clientOperationId = randomUUID()
  const provisionalConvId = ConversationIdSchema.parse(randomUUID())
  const speakingMode = args.speakingMode ?? 'when_mentioned'
  const botInputs = (args.botMembers ?? []).map((b) => ({
    bot_id: b.botId,
    mentionable_by: b.mentionableBy ?? 'members',
    speaking_mode: b.speakingMode ?? 'conversation'
  }))

  const created = await callChatApi(s, withAuth, cb, (auth) =>
    client.createGroupConversation(auth, {
      clientOperationId,
      conversationId: provisionalConvId,
      groupTitle: title,
      speakingMode,
      memberAccountIds: args.memberAccountIds ?? [],
      botMembers: botInputs
    })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (created.ok) {
    const view = await s.store.upsertGroupConversation(created.value)
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    if (!view) {
      return { ok: false, error: { kind: 'not-found' } }
    }
    cb.emit([view.id])
    return { ok: true, value: view }
  }

  if (created.error.kind === 'unreachable') {
    const payload = createGroupConversationBody({
      clientOperationId,
      conversationId: provisionalConvId,
      groupTitle: title,
      speakingMode,
      memberAccountIds: args.memberAccountIds ?? [],
      botMembers: botInputs
    })
    const localView = await s.store.createPendingGroup({
      conversationId: provisionalConvId,
      clientOperationId,
      title,
      speakingMode,
      origin: 'native',
      folderWorkspaceId: args.folderWorkspaceId ?? null,
      sidebarOrder: null,
      memberAccountIds: args.memberAccountIds ?? [],
      botMembers: (args.botMembers ?? []).map((b) => ({
        botId: b.botId,
        displayName: b.displayName,
        agentKind: b.agentKind,
        avatarSeed: b.avatarSeed ?? b.botId,
        mentionableBy: b.mentionableBy,
        speakingMode: b.speakingMode
      })),
      createdAt: new Date(now()).toISOString(),
      payloadJson: JSON.stringify(payload)
    })
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    cb.emit([localView.id])
    s.outbox.drain()
    return { ok: true, value: localView }
  }

  return created
}

export async function updateGroupOp(
  ctx: GroupServiceContext,
  args: {
    conversationId: ConversationId
    title?: string
    speakingMode?: GroupSpeakingModeView
    groupAvatarAsset?: string | null
  }
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb } = ctx
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.updateGroupConversation(auth, {
      conversationId: args.conversationId,
      clientOperationId: randomUUID(),
      groupTitle: args.title,
      speakingMode: args.speakingMode,
      groupAvatarAsset: args.groupAvatarAsset
    })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  const view = await s.store.upsertGroupConversation(res.value)
  if (!view) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  cb.emit([view.id])
  return { ok: true, value: view }
}

export async function addGroupMembersOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; memberAccountIds: readonly AccountId[] }
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb } = ctx
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.addGroupMembers(auth, {
      conversationId: args.conversationId,
      clientOperationId: randomUUID(),
      memberAccountIds: args.memberAccountIds
    })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  const view = await s.store.upsertGroupConversation(res.value)
  if (!view) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  cb.emit([view.id])
  return { ok: true, value: view }
}

export async function removeGroupMemberOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; accountId: AccountId | 'me' }
): Promise<ChatResult<{ removed: boolean; conversation: GroupConversationView | null }>> {
  const { session: s, client, withAuth, cb } = ctx
  const isSelf = args.accountId === 'me' || args.accountId === s.accountId
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.removeGroupMember(auth, {
      conversationId: args.conversationId,
      accountId: args.accountId,
      clientOperationId: randomUUID()
    })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  if (isSelf) {
    await s.store.deleteLocalConversation(args.conversationId)
    cb.emit([args.conversationId])
    return { ok: true, value: { removed: true, conversation: null } }
  }
  const view = res.value.conversation
    ? await s.store.upsertGroupConversation(res.value.conversation)
    : s.store.getGroupView(args.conversationId)
  cb.emit([args.conversationId])
  return { ok: true, value: { removed: true, conversation: view } }
}

export async function transferGroupOwnerOp(
  ctx: GroupServiceContext,
  args: {
    conversationId: ConversationId
    accountId: AccountId
    role?: 'owner' | 'admin' | 'member'
  }
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb } = ctx
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.transferGroupOwner(auth, {
      conversationId: args.conversationId,
      clientOperationId: randomUUID(),
      accountId: args.accountId,
      role: args.role
    })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  const view = await s.store.upsertGroupConversation(res.value)
  if (!view) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  cb.emit([view.id])
  return { ok: true, value: view }
}

export async function closeGroupOp(
  ctx: GroupServiceContext,
  conversationId: ConversationId
): Promise<ChatResult<GroupConversationView>> {
  const { session: s, client, withAuth, cb } = ctx
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.closeGroup(auth, { conversationId, clientOperationId: randomUUID() })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  const view = await s.store.upsertGroupConversation(res.value)
  if (!view) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  cb.emit([view.id])
  return { ok: true, value: view }
}

export {
  acceptGroupInviteOp,
  createChatGroupFacade,
  createGroupInviteOp,
  groupHistoryOp,
  listGroupInvitesOp,
  listMessageReadersOp,
  mutateGroupBotOp,
  previewGroupInviteOp,
  revokeGroupInviteOp
} from './chat-group-invite-bot-ops'
