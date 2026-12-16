// Window IPC handlers and account-scoped change broadcasts for Group/People Private Copilot.
import { ipcMain } from 'electron'
import {
  PRIVATE_COPILOT_CHANGED_CHANNEL,
  PRIVATE_COPILOT_IPC_CHANNELS,
  PrivateCopilotCancelTaskArgs,
  PrivateCopilotDelegateTaskArgs,
  PrivateCopilotDismissAllArgs,
  PrivateCopilotDismissArgs,
  PrivateCopilotMarkNotificationsReadArgs,
  PrivateCopilotSaveTaskArgs,
  PrivateCopilotSetConfigArgs,
  type PrivateCopilotChangedEvent
} from '../../shared/conversations/private-copilot'
import type { GroupPrivateCopilotService } from '../people/private-copilot/private-copilot-service'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { sendToTrustedUIRenderer } from './ui'

export function broadcastPrivateCopilotChanged(event: PrivateCopilotChangedEvent): void {
  sendToTrustedUIRenderer(PRIVATE_COPILOT_CHANGED_CHANNEL, event)
}

export function registerPrivateCopilotHandlers(
  copilot: GroupPrivateCopilotService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.snapshot, () => copilot.snapshot())
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.setConfig, (_event, raw: unknown) =>
    copilot.setConfig(PrivateCopilotSetConfigArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.dismissSuggestion, (_event, raw: unknown) =>
    copilot.dismissSuggestion(PrivateCopilotDismissArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.dismissAllSuggestions, (_event, raw: unknown) =>
    copilot.dismissAllSuggestions(PrivateCopilotDismissAllArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.saveTask, (_event, raw: unknown) =>
    copilot.savePrivateTask(PrivateCopilotSaveTaskArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.delegateTask, (_event, raw: unknown) =>
    copilot.delegatePrivateTask(PrivateCopilotDelegateTaskArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.cancelTask, (_event, raw: unknown) =>
    copilot.cancelPrivateTask(PrivateCopilotCancelTaskArgs.parse(raw))
  )
  ipc.handle(PRIVATE_COPILOT_IPC_CHANNELS.markNotificationsRead, (_event, raw: unknown) =>
    copilot.markNotificationsRead(PrivateCopilotMarkNotificationsReadArgs.parse(raw))
  )
}
