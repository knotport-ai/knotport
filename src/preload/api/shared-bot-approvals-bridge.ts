import { ipcRenderer } from 'electron'
import {
  SHARED_BOT_APPROVALS_CHANNELS,
  type SharedBotPendingApproval
} from '../../shared/bots/shared-bot-pending-approvals'
import type { SharedBotApprovalsApi } from './shared-bot-approvals-api'

export const sharedBotApprovalsApi: SharedBotApprovalsApi = {
  list: (args) => ipcRenderer.invoke(SHARED_BOT_APPROVALS_CHANNELS.list, args),
  respond: (input) => ipcRenderer.invoke(SHARED_BOT_APPROVALS_CHANNELS.respond, input),
  onChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      approvals: readonly SharedBotPendingApproval[]
    ) => callback(approvals)
    ipcRenderer.on(SHARED_BOT_APPROVALS_CHANNELS.changed, listener)
    return () => ipcRenderer.removeListener(SHARED_BOT_APPROVALS_CHANNELS.changed, listener)
  }
}
