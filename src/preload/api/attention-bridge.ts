import { ipcRenderer } from 'electron'
import { ATTENTION_CHANGED_CHANNEL } from '../../shared/attention/attention-view'
import type { PreloadApi } from '../api-types'

export const attentionApi = {
  view: () => ipcRenderer.invoke('attention:view'),
  card: () => ipcRenderer.invoke('attention:card'),
  deliverNow: () => ipcRenderer.invoke('attention:deliverNow'),
  open: (alert) => ipcRenderer.invoke('attention:open', alert),
  closeCard: (wakes) => ipcRenderer.invoke('attention:closeCard', wakes),
  forget: () => ipcRenderer.invoke('attention:forget'),
  onChanged: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(ATTENTION_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(ATTENTION_CHANGED_CHANNEL, listener)
  }
} satisfies PreloadApi['attention']
