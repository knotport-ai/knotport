import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import {
  KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type KnotportCloudSignInProgress,
  type KnotportProfileListResult,
  type SwitchKnotportProfileResult,
  type TransferKnotportProfileProjectResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const knotportProfilesApi = {
  // A getter: the Tauri shell evaluates this table where no Node `process` exists.
  get initialManagedDevice() {
    return typeof process !== 'undefined' && process.argv.includes('--knotport-managed-device')
  },
  list: () => ipcRenderer.invoke('knotportProfiles:list'),
  authStatus: () => ipcRenderer.invoke('knotportProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: KnotportCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: KnotportCloudSignInProgress | null): void =>
      callback(progress)
    ipcRenderer.on(KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
    return () =>
      ipcRenderer.removeListener(KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('knotportProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('knotportProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchKnotportProfileResult> =>
        ipcRenderer.invoke('knotportProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'relaunching'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferKnotportProfileProjectResult> =>
      ipcRenderer.invoke('knotportProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: KnotportProfileListResult = await ipcRenderer.invoke('knotportProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.willRelaunch === true
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('knotportProfiles:findProjectProfiles', args),
  connectCurrent: (args) => ipcRenderer.invoke('knotportProfiles:connectCurrent', args),
  connectAnotherAccount: () => ipcRenderer.invoke('knotportProfiles:connectAnotherAccount'),
  listSavedAccounts: () => ipcRenderer.invoke('knotportProfiles:listSavedAccounts'),
  switchKnotportAccount: (args) => ipcRenderer.invoke('knotportProfiles:switchAccount', args),
  signOutKnotportAccount: (args) => ipcRenderer.invoke('knotportProfiles:signOutAccount', args),
  openAccountPortal: (args) => ipcRenderer.invoke('knotportProfiles:openAccountPortal', args),
  signInProgress: () => ipcRenderer.invoke('knotportProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('knotportProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('knotportProfiles:refreshAuth'),
  signOutCurrent: () => ipcRenderer.invoke('knotportProfiles:signOutCurrent'),
  selectOrg: (args) => ipcRenderer.invoke('knotportProfiles:selectOrg', args),
  orgMembersList: (args) => ipcRenderer.invoke('knotportProfiles:orgMembersList', args),
  orgMemberInvite: (args) => ipcRenderer.invoke('knotportProfiles:orgMemberInvite', args),
  orgInviteRevoke: (args) => ipcRenderer.invoke('knotportProfiles:orgInviteRevoke', args),
  orgMemberChangeRole: (args) => ipcRenderer.invoke('knotportProfiles:orgMemberChangeRole', args),
  orgMemberRemove: (args) => ipcRenderer.invoke('knotportProfiles:orgMemberRemove', args),
  openCloudConsole: (args) => ipcRenderer.invoke('knotportProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('knotportProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('knotportProfiles:accountDeletionStart', args)
} satisfies PreloadApi['knotportProfiles']
