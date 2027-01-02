// The saved invite link, for a window that may not be signed in yet.
import { ipcMain } from 'electron'
import { z } from 'zod'
import { INVITE_TEXT_MAX_LENGTH } from '../../shared/invites/invite-link'
import { INVITE_IPC_CHANNELS } from '../../shared/invites/invite-view'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { PendingInviteStore } from '../startup/pending-invite-store'
import { getTrustedUIRendererWebContents } from './ui'

const ClearArgs = lazyZodSchema(() =>
  z.strictObject({ invite: z.string().min(1).max(INVITE_TEXT_MAX_LENGTH) })
)

export function registerPendingInviteHandlers(pending: PendingInviteStore): void {
  void pending.forgetExpired()
  ipcMain.handle(INVITE_IPC_CHANNELS.peekPending, (event) =>
    event.sender === getTrustedUIRendererWebContents() ? pending.peek() : null
  )
  ipcMain.handle(INVITE_IPC_CHANNELS.clearPending, (_event, raw: unknown) => {
    const parsed = ClearArgs.safeParse(raw)
    return parsed.success ? pending.clear(parsed.data.invite) : undefined
  })
}
