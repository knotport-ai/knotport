/** Managed knotportd servers over SSH; desktop-only, so web clients leave it undefined. */
import { ipcRenderer } from 'electron'
import type {
  KnotportdDeltaMovePreview,
  KnotportdDeltaMoveResult,
  KnotportdManagedCancelStopResult,
  KnotportdManagedConversionResult,
  KnotportdManagedDeployResult,
  KnotportdManagedForgetResult,
  KnotportdManagedPastLiveTerminals,
  KnotportdManagedPendingMigrationRow,
  KnotportdManagedRecoveryResult,
  KnotportdManagedRestartResult,
  KnotportdManagedStaleLockReclaimRequest,
  KnotportdManagedStaleLockReclaimResult,
  KnotportdManagedRollbackResult,
  KnotportdManagedRuntimeStatus,
  KnotportdManagedStopResult
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  RuntimeSshAccessLinkRequest,
  RuntimeSshAccessUnlinkRequest
} from '../../../shared/remote-runtime/host-catalog/runtime-ssh-access'

export type ManagedKnotportdPreloadApi = {
  deploy: (args: {
    name: string
    sshTargetId: string
    force?: boolean
  }) => Promise<KnotportdManagedDeployResult>
  getStatus: (args: { selector: string }) => Promise<KnotportdManagedRuntimeStatus>
  update: (args: {
    selector: string
    force?: boolean
    pastLiveTerminals?: KnotportdManagedPastLiveTerminals
  }) => Promise<KnotportdManagedDeployResult>
  rollback: (args: { selector: string }) => Promise<KnotportdManagedRollbackResult>
  recover: (args: {
    selector: string
    /** Restore the snapshot over state a rejected build changed; see KNOTPORTD_RECOVERY_CHANGED_STATE_CODE. */
    acceptChangedState?: boolean
  }) => Promise<KnotportdManagedRecoveryResult>
  /** Restarts from this client's SSH session; refused while terminals run. */
  restart: (args: { selector: string }) => Promise<KnotportdManagedRestartResult>
  /** Without `yes`, only reports whether the host's instance lock may be cleared. */
  reclaimStaleLock: (
    args: { selector: string } & KnotportdManagedStaleLockReclaimRequest
  ) => Promise<KnotportdManagedStaleLockReclaimResult>
  stop: (args: { selector: string }) => Promise<KnotportdManagedStopResult>
  cancelStop: (args: { selector: string }) => Promise<KnotportdManagedCancelStopResult>
  forget: (args: { selector: string }) => Promise<KnotportdManagedForgetResult>
  linkSshAccess: (args: RuntimeSshAccessLinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  unlinkSshAccess: (args: RuntimeSshAccessUnlinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  convertSshHost: (args: {
    sshTargetId: string
    name: string
  }) => Promise<KnotportdManagedConversionResult>
  listPendingMigrations: () => Promise<KnotportdManagedPendingMigrationRow[]>
  previewDeltaMove: (args: { sshTargetId: string }) => Promise<KnotportdDeltaMovePreview>
  moveDelta: (args: { sshTargetId: string }) => Promise<KnotportdDeltaMoveResult>
  keepServerVersion: (args: { sshTargetId: string }) => Promise<void>
  /** "Move anyway": the next connect leaves what can't move on this desktop. */
  allowMoveLeavingBehind: (args: { sshTargetId: string }) => Promise<void>
}

export const managedKnotportdApi: ManagedKnotportdPreloadApi = {
  deploy: (args) => ipcRenderer.invoke('runtimeEnvironments:deployKnotportd', args),
  getStatus: (args) => ipcRenderer.invoke('runtimeEnvironments:getKnotportdStatus', args),
  update: (args) => ipcRenderer.invoke('runtimeEnvironments:updateKnotportd', args),
  rollback: (args) => ipcRenderer.invoke('runtimeEnvironments:rollbackKnotportd', args),
  recover: (args) => ipcRenderer.invoke('runtimeEnvironments:recoverKnotportd', args),
  restart: (args) => ipcRenderer.invoke('runtimeEnvironments:restartKnotportd', args),
  reclaimStaleLock: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:reclaimKnotportdStaleLock', args),
  stop: (args) => ipcRenderer.invoke('runtimeEnvironments:stopKnotportd', args),
  cancelStop: (args) => ipcRenderer.invoke('runtimeEnvironments:cancelKnotportdStop', args),
  forget: (args) => ipcRenderer.invoke('runtimeEnvironments:forgetKnotportd', args),
  linkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:linkSshAccess', args),
  unlinkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:unlinkSshAccess', args),
  convertSshHost: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:convertSshHostToManagedKnotportd', args),
  listPendingMigrations: () =>
    ipcRenderer.invoke('runtimeEnvironments:listPendingKnotportdMigrations'),
  previewDeltaMove: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:previewKnotportdDeltaMove', args),
  moveDelta: (args) => ipcRenderer.invoke('runtimeEnvironments:moveKnotportdDelta', args),
  keepServerVersion: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:keepKnotportdServerVersion', args),
  allowMoveLeavingBehind: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:allowKnotportdMoveLeavingBehind', args)
}
