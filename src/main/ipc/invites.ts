// Window IPC for invites: what a link is, accepting it, and the personal links this account made.
import { ipcMain } from 'electron'
import { z } from 'zod'
import { ConversationIdSchema } from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { INVITE_TEXT_MAX_LENGTH } from '../../shared/invites/invite-link'
import {
  INVITE_IPC_CHANNELS,
  PERSONAL_INVITE_MAX_DAYS,
  PERSONAL_INVITE_MAX_USES,
  PERSONAL_INVITE_NOTE_MAX_LENGTH
} from '../../shared/invites/invite-view'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { InviteLinkService } from '../people/invites/invite-link-service'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

const InviteArgs = lazyZodSchema(() =>
  z.strictObject({
    invite: z.string().min(1).max(INVITE_TEXT_MAX_LENGTH),
    accountId: AccountIdSchema
  })
)
const AcceptedArgs = lazyZodSchema(() =>
  z.strictObject({
    accountId: AccountIdSchema,
    accepted: z.discriminatedUnion('kind', [
      z.strictObject({
        outcome: z.literal('opened'),
        kind: z.literal('personal'),
        accountId: AccountIdSchema,
        name: z.string(),
        conversationId: ConversationIdSchema.nullable()
      }),
      z.strictObject({
        outcome: z.literal('opened'),
        kind: z.literal('group'),
        conversationId: ConversationIdSchema
      })
    ])
  })
)
const InviteIdArgs = lazyZodSchema(() => z.strictObject({ inviteId: z.string().min(1).max(128) }))
const CreatePersonalArgs = lazyZodSchema(() =>
  z.strictObject({
    note: z.string().max(PERSONAL_INVITE_NOTE_MAX_LENGTH).optional(),
    expiresInDays: z.number().int().min(1).max(PERSONAL_INVITE_MAX_DAYS).optional(),
    maxUses: z.number().int().min(1).max(PERSONAL_INVITE_MAX_USES).optional()
  })
)

export function registerInviteHandlers(
  invites: InviteLinkService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(INVITE_IPC_CHANNELS.resolve, (_event, raw: unknown) =>
    invites.resolve(InviteArgs.parse(raw))
  )
  ipc.handle(INVITE_IPC_CHANNELS.redeem, (_event, raw: unknown) =>
    invites.redeem(InviteArgs.parse(raw))
  )
  ipc.handle(INVITE_IPC_CHANNELS.prepareChat, (_event, raw: unknown) =>
    invites.prepareChat(AcceptedArgs.parse(raw))
  )
  ipc.handle(INVITE_IPC_CHANNELS.createPersonal, (_event, raw: unknown) =>
    invites.createPersonal(CreatePersonalArgs.parse(raw))
  )
  ipc.handle(INVITE_IPC_CHANNELS.listPersonal, () => invites.listPersonal())
  ipc.handle(INVITE_IPC_CHANNELS.revokePersonal, (_event, raw: unknown) =>
    invites.revokePersonal(InviteIdArgs.parse(raw).inviteId)
  )
}
