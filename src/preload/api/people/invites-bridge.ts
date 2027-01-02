import { ipcRenderer } from 'electron'
import {
  INVITE_IPC_CHANNELS,
  INVITE_PENDING_CHANNEL,
  type InvitesApi
} from '../../../shared/invites/invite-view'

export const invitesApi: InvitesApi = {
  onPending: (callback) => {
    const listener = () => callback()
    ipcRenderer.on(INVITE_PENDING_CHANNEL, listener)
    return () => ipcRenderer.removeListener(INVITE_PENDING_CHANNEL, listener)
  },
  peekPending: () => ipcRenderer.invoke(INVITE_IPC_CHANNELS.peekPending),
  clearPending: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.clearPending, args),
  resolve: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.resolve, args),
  redeem: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.redeem, args),
  prepareChat: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.prepareChat, args),
  createPersonal: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.createPersonal, args),
  listPersonal: () => ipcRenderer.invoke(INVITE_IPC_CHANNELS.listPersonal),
  revokePersonal: (args) => ipcRenderer.invoke(INVITE_IPC_CHANNELS.revokePersonal, args)
}
