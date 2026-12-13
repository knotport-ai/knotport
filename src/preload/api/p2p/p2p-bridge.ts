import { ipcRenderer } from 'electron'
import {
  P2P_EVENT_CHANNEL,
  P2P_LIST_RECEIVED_FILES_CHANNEL,
  P2P_SAVE_RECEIVED_FILE_CHANNEL,
  type P2pPushEvent
} from '../../../shared/p2p/p2p-events'
import type { P2pApi } from './p2p-api'

export const p2pApi: P2pApi = {
  onP2pEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: P2pPushEvent) => callback(payload)
    ipcRenderer.on(P2P_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(P2P_EVENT_CHANNEL, listener)
  },
  listReceivedFiles: (peerEndpointId) =>
    ipcRenderer.invoke(P2P_LIST_RECEIVED_FILES_CHANNEL, peerEndpointId),
  saveReceivedFile: (peerEndpointId, transferId) =>
    ipcRenderer.invoke(P2P_SAVE_RECEIVED_FILE_CHANNEL, peerEndpointId, transferId)
}
