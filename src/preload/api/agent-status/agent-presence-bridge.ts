import { ipcRenderer } from 'electron'
import type { AgentPresenceApi, PresenceFrame } from '../../../shared/agent-presence'

let nextSubscription = 1

export const agentPresenceApi: AgentPresenceApi = {
  snapshot: (subjects) => ipcRenderer.invoke('presence:snapshot', subjects),
  subscribe: (subjects, onFrame) => {
    const id = `presence-${nextSubscription++}`
    const listener = (
      _event: Electron.IpcRendererEvent,
      subscription: string,
      delivery: number,
      frame: PresenceFrame
    ) => {
      if (subscription !== id) {
        return
      }
      try {
        onFrame(frame)
      } finally {
        ipcRenderer.send('presence:ack', id, delivery)
      }
    }
    ipcRenderer.on('presence:frame', listener)
    ipcRenderer.send('presence:subscribe', id, subjects)
    return () => {
      ipcRenderer.removeListener('presence:frame', listener)
      ipcRenderer.send('presence:unsubscribe', id)
    }
  }
}
