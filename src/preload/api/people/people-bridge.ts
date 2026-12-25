import { ipcRenderer } from 'electron'
import { PEOPLE_CHANGED_CHANNEL, type PeopleSnapshot } from '../../../shared/conversations/people'
import {
  NEARBY_CHANGED_CHANNEL,
  type NearbyPeopleApi,
  type NearbySnapshot
} from '../../../shared/conversations/nearby-people'
import type { PreloadApi } from '../../api-types'

const nearbyPeopleApi: NearbyPeopleApi = {
  snapshot: () => ipcRenderer.invoke('people:nearby:snapshot'),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: NearbySnapshot) =>
      callback(snapshot)
    ipcRenderer.on(NEARBY_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(NEARBY_CHANGED_CHANNEL, listener)
  },
  setVisible: (input) => ipcRenderer.invoke('people:nearby:setVisible', input),
  request: (input) => ipcRenderer.invoke('people:nearby:request', input),
  decide: (input) => ipcRenderer.invoke('people:nearby:decide', input)
}

export const peopleApi = {
  nearby: nearbyPeopleApi,
  snapshot: () => ipcRenderer.invoke('people:snapshot'),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: PeopleSnapshot) =>
      callback(snapshot)
    ipcRenderer.on(PEOPLE_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(PEOPLE_CHANGED_CHANNEL, listener)
  },
  refresh: () => ipcRenderer.invoke('people:refresh'),
  lookUp: (args) => ipcRenderer.invoke('people:lookUp', args),
  contactProfile: (args) => ipcRenderer.invoke('people:contactProfile', args),
  setContactNote: (args) => ipcRenderer.invoke('people:setContactNote', args),
  sendRequest: (args) => ipcRenderer.invoke('people:sendRequest', args),
  accept: (args) => ipcRenderer.invoke('people:accept', args),
  decline: (args) => ipcRenderer.invoke('people:decline', args),
  remove: (args) => ipcRenderer.invoke('people:remove', args),
  permissions: (args) => ipcRenderer.invoke('people:permissions', args),
  setPermissions: (args) => ipcRenderer.invoke('people:setPermissions', args),
  accountProfile: () => ipcRenderer.invoke('people:accountProfile'),
  updateAccountProfile: (args) => ipcRenderer.invoke('people:updateAccountProfile', args),
  accountSecurity: () => ipcRenderer.invoke('people:accountSecurity'),
  revokeAccountSession: (args) => ipcRenderer.invoke('people:revokeAccountSession', args),
  confirmAccountDevice: (args) => ipcRenderer.invoke('people:confirmAccountDevice', args),
  requestDeviceConfirmationCode: () => ipcRenderer.invoke('people:requestDeviceConfirmationCode'),
  confirmDeviceWithProof: (args) => ipcRenderer.invoke('people:confirmDeviceWithProof', args),
  searchImage: (args) => ipcRenderer.invoke('people:searchImage', args)
} satisfies PreloadApi['people']
