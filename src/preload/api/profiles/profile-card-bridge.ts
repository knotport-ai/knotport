import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'

export const profileCardApi = {
  scanLocalAgentMarkdown: () => ipcRenderer.invoke('profileCard:scanLocalAgentMarkdown'),
  buildWithAgent: (selectedSourceIds, options) =>
    ipcRenderer.invoke('profileCard:buildWithAgent', selectedSourceIds, options),
  getLocalProfileCard: () => ipcRenderer.invoke('profileCard:getLocalProfileCard'),
  saveLocalProfileCard: (args) => ipcRenderer.invoke('profileCard:saveLocalProfileCard', args),
  clearLocalProfileCard: () => ipcRenderer.invoke('profileCard:clearLocalProfileCard')
} satisfies PreloadApi['profileCard']
