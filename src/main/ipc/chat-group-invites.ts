// Window IPC for a group's invite links and the people who asked to join through one.
import { z } from 'zod'
import {
  CHAT_IPC_CHANNELS,
  ConversationIdSchema,
  JOIN_REQUESTS_CHANGED_CHANNEL,
  type GroupJoinRequestsChangedEvent
} from '../../shared/conversations/chat-view'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { ChatService } from '../people/chat/chat-service'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { sendToTrustedUIRenderer } from './ui'

const ConversationIdArgs = lazyZodSchema(() => z.object({ conversationId: ConversationIdSchema }))
const TokenArgs = lazyZodSchema(() => z.object({ token: z.string().min(1) }))
const CreateGroupInviteArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    expiresInSeconds: z.number().int().min(60).max(2_592_000).optional(),
    maxUses: z.number().int().min(1).max(10_000).optional(),
    showNameInPreview: z.boolean().optional(),
    requiresApproval: z.boolean().optional()
  })
)
const UpdateGroupInviteArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    inviteId: z.string().min(1),
    showNameInPreview: z.boolean().optional(),
    requiresApproval: z.boolean().optional()
  })
)
const DecideGroupJoinRequestArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    requestId: z.string().min(1),
    decision: z.enum(['approve', 'decline'])
  })
)
const RevokeGroupInviteArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    inviteId: z.string().min(1)
  })
)

export function broadcastJoinRequestsChanged(event: GroupJoinRequestsChangedEvent): void {
  sendToTrustedUIRenderer(JOIN_REQUESTS_CHANGED_CHANNEL, event)
}

export function registerGroupInviteHandlers(chat: ChatService, ipc: IpcHandleRegistrar): void {
  ipc.handle(CHAT_IPC_CHANNELS.createGroupInvite, (_event, raw: unknown) =>
    chat.groups.createGroupInvite(CreateGroupInviteArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.listGroupInvites, (_event, raw: unknown) =>
    chat.groups.listGroupInvites(ConversationIdArgs.parse(raw).conversationId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.updateGroupInvite, (_event, raw: unknown) =>
    chat.groups.updateGroupInvite(UpdateGroupInviteArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.listGroupJoinRequests, (_event, raw: unknown) =>
    chat.groups.listGroupJoinRequests(ConversationIdArgs.parse(raw).conversationId)
  )
  ipc.handle(CHAT_IPC_CHANNELS.decideGroupJoinRequest, (_event, raw: unknown) =>
    chat.groups.decideGroupJoinRequest(DecideGroupJoinRequestArgs.parse(raw))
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
}
