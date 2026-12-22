import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
// Window IPC handlers for Phase 6a/6b chat delegations (`chat:*Delegation*`).
import { ipcMain } from 'electron'
import { z } from 'zod'
import {
  CHAT_IPC_CHANNELS,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../shared/conversations/chat-view'
import { DELEGATION_COMMENT_MAX_CHARS } from '../../shared/conversations/delegation-comment'
import {
  DELEGATION_MAX_SUBJECT_CHARS,
  DelegationPurposeWire,
  DelegationSenderInputWire,
  DelegationStateWire,
  DelegationTargetInputWire
} from '../../shared/conversations/delegation-wire'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { ChatService } from '../people/chat/chat-service'

const ListDelegationsArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    state: z.enum(['open', 'settled', 'all']).optional(),
    limit: z.number().int().min(1).max(200).optional()
  })
)
const DelegationIdArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)
const CreateDelegationArgs = lazyZodSchema(() =>
  z.object({
    conversationId: ConversationIdSchema,
    from: DelegationSenderInputWire.optional(),
    to: DelegationTargetInputWire,
    purpose: DelegationPurposeWire,
    subject: z.string().trim().min(1).max(DELEGATION_MAX_SUBJECT_CHARS),
    details: z.string().max(32_768).optional(),
    passToOwner: z.boolean().optional(),
    replyToMessageId: ServerMessageIdSchema.nullable().optional()
  })
)
const AskBackDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    questionText: z.string().trim().min(1).max(32_768),
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)
const AnswerDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    answerText: z.string().trim().min(1).max(32_768),
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)
const CommentDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    text: z.string().trim().min(1).max(DELEGATION_COMMENT_MAX_CHARS)
  })
)
const CompleteDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    resultText: z.string().max(32_768).nullable().optional(),
    resultAttachmentIds: z.array(z.string().min(1)).max(32).optional(),
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)
const ReasonDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    reason: z.string().max(2_048).nullable().optional(),
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)
const PassToPersonDelegationArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    note: z.string().max(2_048).nullable().optional(),
    expectedFromState: DelegationStateWire.optional(),
    expectedVersion: z.number().int().min(1).optional()
  })
)

const DiscussionControlArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    expectedVersion: z.number().int().min(1).optional()
  })
)
const CloseDiscussionArgs = lazyZodSchema(() =>
  z.object({
    delegationId: DelegationIdSchema,
    expectedVersion: z.number().int().min(1).optional(),
    outcome: z.enum(['concluded', 'stopped']),
    resultText: z.string().trim().min(1).max(32_768)
  })
)

export function registerChatDelegationHandlers(
  chat: ChatService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(CHAT_IPC_CHANNELS.listDelegations, (_event, raw: unknown) =>
    chat.delegations.list(ListDelegationsArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.getDelegation, (_event, raw: unknown) =>
    chat.delegations.get({ delegationId: DelegationIdArgs.parse(raw).delegationId })
  )
  ipc.handle(CHAT_IPC_CHANNELS.createDelegation, (_event, raw: unknown) =>
    chat.delegations.create(CreateDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.acceptDelegation, (_event, raw: unknown) =>
    chat.delegations.accept(DelegationIdArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.askBackDelegation, (_event, raw: unknown) =>
    chat.delegations.askBack(AskBackDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.answerDelegation, (_event, raw: unknown) =>
    chat.delegations.answer(AnswerDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.commentDelegation, (_event, raw: unknown) =>
    chat.delegations.discussion.comment(CommentDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.completeDelegation, (_event, raw: unknown) =>
    chat.delegations.complete(CompleteDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.declineDelegation, (_event, raw: unknown) =>
    chat.delegations.decline(ReasonDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.passToPersonDelegation, (_event, raw: unknown) =>
    chat.delegations.passToPerson(PassToPersonDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.failDelegation, (_event, raw: unknown) =>
    chat.delegations.fail(ReasonDelegationArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.withdrawDelegation, (_event, raw: unknown) =>
    chat.delegations.withdraw(DelegationIdArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.pauseDiscussion, (_event, raw: unknown) =>
    chat.delegations.discussion.pause(DiscussionControlArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.resumeDiscussion, (_event, raw: unknown) =>
    chat.delegations.discussion.resume(DiscussionControlArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.extendDiscussion, (_event, raw: unknown) =>
    chat.delegations.discussion.extend(DiscussionControlArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.approveDiscussion, (_event, raw: unknown) =>
    chat.delegations.discussion.approve(DiscussionControlArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.closeDiscussion, (_event, raw: unknown) =>
    chat.delegations.discussion.close(CloseDiscussionArgs.parse(raw))
  )
  ipc.handle(CHAT_IPC_CHANNELS.listDiscussionEvents, (_event, raw: unknown) =>
    chat.delegations.discussion.listEvents({
      delegationId: DelegationIdArgs.parse(raw).delegationId
    })
  )
}
