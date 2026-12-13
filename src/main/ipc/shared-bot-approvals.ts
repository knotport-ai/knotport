// Window-only IPC for owner-local shared Bot approval prompts (People 1:1 DM, Unified Group,
// and Private Mode). Never exposed over remote RPC or synced to knotport-server.
import { ipcMain } from 'electron'
import { sendToTrustedUIRenderer } from './ui'
import { z } from 'zod'
import {
  SHARED_BOT_APPROVALS_CHANNELS,
  type SharedBotPendingApproval
} from '../../shared/bots/shared-bot-pending-approvals'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  respondToSharedBotPendingApproval,
  sharedBotPendingApprovals,
  type ScopedSharedBotPendingApproval,
  type SharedBotPendingApprovalRegistry
} from '../bots/shared-groups/shared-bot-pending-approvals'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

const ListArgs = lazyZodSchema(() =>
  z
    .object({
      conversationId: z.string().trim().min(1).max(256).optional()
    })
    .optional()
)

const RespondArgs = lazyZodSchema(() =>
  z
    .object({
      sessionId: z.string().trim().min(1).max(256),
      promptId: z.string().trim().min(1).max(256),
      optionId: z.string().min(1).max(256).optional(),
      textAnswer: z.string().max(16_384).optional(),
      feedback: z.string().max(4_096).optional(),
      decision: z.enum(['approve', 'approve_and_trust', 'deny']).optional(),
      guidance: z.string().max(8_192).optional()
    })
    .refine(
      (value) =>
        value.optionId !== undefined ||
        value.textAnswer !== undefined ||
        value.decision !== undefined,
      {
        message: 'Either optionId, textAnswer, or decision is required.'
      }
    )
)

export function broadcastSharedBotApprovalsChanged(
  approvals: readonly SharedBotPendingApproval[]
): void {
  sendToTrustedUIRenderer(SHARED_BOT_APPROVALS_CHANNELS.changed, approvals)
}

let activeUnsubscribe: (() => void) | null = null
let publishVisibleApprovals: (() => void) | undefined

export function refreshSharedBotApprovalVisibility(): void {
  publishVisibleApprovals?.()
}

export function registerSharedBotApprovalHandlers(deps?: {
  registry?: SharedBotPendingApprovalRegistry
  broadcast?: (approvals: readonly SharedBotPendingApproval[]) => void
  canAccess?: (entry: ScopedSharedBotPendingApproval) => boolean
  windowIpc?: IpcHandleRegistrar
  additionalIpc?: IpcHandleRegistrar
}): () => void {
  const registry = deps?.registry ?? sharedBotPendingApprovals
  const broadcast = deps?.broadcast ?? broadcastSharedBotApprovalsChanged
  const canAccess = deps?.canAccess ?? (() => false)
  const visible = (entries: readonly ScopedSharedBotPendingApproval[]) =>
    entries
      .filter(canAccess)
      .map(({ ownerAccountId: _ownerAccountId, ownerRequest: _ownerRequest, ...entry }) => entry)

  activeUnsubscribe?.()
  ipcMain.removeHandler(SHARED_BOT_APPROVALS_CHANNELS.list)
  ipcMain.removeHandler(SHARED_BOT_APPROVALS_CHANNELS.respond)

  const windowIpc = deps?.windowIpc ?? ipcMain
  for (const ipc of deps?.additionalIpc ? [windowIpc, deps.additionalIpc] : [windowIpc]) {
    ipc.handle(SHARED_BOT_APPROVALS_CHANNELS.list, (_event, raw?: unknown) => {
      const parsed = ListArgs.parse(raw)
      return visible(registry.list(parsed?.conversationId))
    })
    ipc.handle(SHARED_BOT_APPROVALS_CHANNELS.respond, (_event, raw: unknown) => {
      const parsed = RespondArgs.parse(raw)
      return respondToSharedBotPendingApproval(parsed, { registry, canAccess })
    })
  }

  const unsubscribe = registry.subscribe((entries) => broadcast(visible(entries)))
  activeUnsubscribe = unsubscribe
  publishVisibleApprovals = () => broadcast(visible(registry.list()))
  return () => {
    unsubscribe()
    if (activeUnsubscribe === unsubscribe) {
      activeUnsubscribe = null
      publishVisibleApprovals = undefined
    }
  }
}
