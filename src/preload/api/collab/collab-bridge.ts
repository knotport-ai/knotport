import { ipcRenderer } from 'electron'
import { COLLAB_CHANGED_CHANNEL, COLLAB_IPC_CHANNELS } from '../../../shared/collab/collab-ipc'
import type { CollabApi } from './collab-api'

export const collabApi: CollabApi = {
  snapshot: (args) => ipcRenderer.invoke(COLLAB_IPC_CHANNELS.snapshot, args),
  ratify: (args) => ipcRenderer.invoke(COLLAB_IPC_CHANNELS.ratify, args),
  resolve: (args) => ipcRenderer.invoke(COLLAB_IPC_CHANNELS.resolve, args),
  withdraw: (args) => ipcRenderer.invoke(COLLAB_IPC_CHANNELS.withdraw, args),
  downgrade: (args) => ipcRenderer.invoke(COLLAB_IPC_CHANNELS.downgrade, args),
  onChanged: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(COLLAB_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(COLLAB_CHANGED_CHANNEL, listener)
  }
}
