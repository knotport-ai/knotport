import { homedir } from 'node:os'
import { autoUpdater as nativeUpdater } from 'electron'
import { runWithLaunchPath } from '../../startup/shell-environment/hydrate-shell-path'
import { MacStagingReservations } from './mac-staging-reservations'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS } from '../lifecycle/updater-state'
import { getMacUpdateRunningInstances } from './macos-update-running-instances'
import { isMacInstallerReady, setMacInstallPreflightInProgress } from './updater-mac-install'
import { macStagingTimeout } from './mac-staging-timeout'
import { macCoordinationRoot } from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import {
  recoverMacBrowserSidecars,
  describeMacUpdateBlockers
} from './mac-browser-sidecar-recovery'
import {
  parkServeSupervisorsForInstall,
  serveInstallRefusalMessage
} from '../lifecycle/serve-supervisor-install-park'
import { UpdaterPackageRecovery } from '../linux-package/updater-package-recovery'

export abstract class UpdaterMacInstallPreflight extends UpdaterPackageRecovery {
  protected async preflightMacInstall(pendingVersion: string): Promise<boolean> {
    if (process.platform !== 'darwin') {
      return true
    }
    setMacInstallPreflightInProgress(true)
    const ended = this.installEnd.signal
    let blockers: number[]
    try {
      blockers = await getMacUpdateRunningInstances()
      blockers = await recoverMacBrowserSidecars(process.execPath, blockers)
    } catch {
      if (ended.aborted) {
        return false
      }
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      this.sendInstallFailureStatus({
        state: 'error',
        version: pendingVersion,
        retryAction: 'install',
        message:
          'Could not check for other running Knotport instances. Knotport remains open. Try again. If the check keeps failing, close the other Knotport instances and background knotport serve servers, then quit Knotport to let the update install on exit. Reopen Knotport afterwards.'
      })
      recordUpdaterLifecycle('macos_running_instances_check_failed')
      return false
    }
    if (ended.aborted) {
      return false
    }
    // The desktop parks even with no blockers so its commit also holds helpers started later.
    // A supervised serve is itself its supervisor's child, which a blocker-free park would stop.
    const park =
      blockers.length > 0 || this.updateInstallMode === 'interactive'
        ? await parkServeSupervisorsForInstall(process.execPath, blockers, {
            macUserDataRoot: macCoordinationRoot(homedir()),
            listBlockers: () => getMacUpdateRunningInstances()
          })
        : null
    if (ended.aborted || park?.kind === 'released') {
      return false
    }
    // Registered serve supervisors can park their servers; other blockers remain refused.
    // Only a bundle that cannot be resolved refuses with no pids, and then nothing can block it.
    if (park?.kind === 'refused' && park.pids.length > 0) {
      const instances = await describeMacUpdateBlockers(process.execPath, park.pids)
      if (ended.aborted) {
        return false
      }
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      this.sendInstallFailureStatus({
        state: 'error',
        version: pendingVersion,
        retryAction: 'install',
        message: serveInstallRefusalMessage(park),
        installBlock: {
          reason: park.reason === 'unregistered' ? 'running-instances' : park.reason,
          instances
        }
      })
      recordUpdaterLifecycle('macos_install_blocked_by_running_instances', {
        pids: park.pids.slice(0, 10).join(', '),
        count: park.pids.length,
        reason: park.reason
      })
      return false
    }

    return true
  }

  // Squirrel does not identify the request that produced a native result. After an interruption
  // the feed stays pinned, but no readiness notification can authorize a restart.
  protected readonly macStagingReservations = new MacStagingReservations()
  protected interruptedMacStaging: string | null = null

  protected interruptMacStaging(version: string): void {
    this.interruptedMacStaging = version
    this.macInstallerStagingVersion = version
    this.quitAndInstallNativeInvoked = false
    this.resetQuitForUpdateState()
    this.sendToMainWindow('updater:quitAndInstallAborted')
  }

  protected retryInterruptedMacStaging(version: string): boolean {
    if (this.interruptedMacStaging !== version || isMacInstallerReady(version)) {
      return false
    }
    if (this.macDeferredStagingTimer) {
      return true
    }
    // Refresh only the same verified ZIP. Restart requires a fresh request after readiness.
    this.sendStatus({ state: 'downloading', percent: 100, version })
    this.macDeferredStagingTimer = setTimeout(() => {
      this.macDeferredStagingTimer = null
      this.sendInstallFailureStatus(
        macStagingTimeout(version, MAC_DEFERRED_STAGING_TIMEOUT_MS, 'retry')
      )
    }, MAC_DEFERRED_STAGING_TIMEOUT_MS)
    try {
      runWithLaunchPath(() => nativeUpdater.checkForUpdates())
    } catch (error) {
      this.failInterruptedMacStaging(error)
    }
    return true
  }

  protected failInterruptedMacStaging(error: unknown): void {
    const version = this.interruptedMacStaging
    if (!version) {
      return
    }
    this.macStagingReservations.rejectRetry()
    this.clearMacDeferredStagingTimer()
    this.macInstallerStagingVersion = null
    this.interruptedMacStaging = null
    this.verifiedPublicDownload = null
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      message: this.withInstallFailureCause(this.getPreCommitInstallFailureMessage(), error)
    })
  }

  protected canCommitStagedMacInstall(): boolean {
    if (!this.publicMacRelease) {
      return true
    }
    // Work may have started during staging. Keep the verified ZIP on a deferred restart.
    this.quitAndInstallNativeInvoked = false
    if (!this.canProceedWithInstall(this.getPendingInstallVersion(), 'public-update')) {
      return false
    }
    this.quitAndInstallNativeInvoked = true
    return true
  }

  protected isAwaitingMacStaging(): boolean {
    return (
      this.isMacStagingDeferredToInstall() &&
      this.quitAndInstallInProgress &&
      this.quitAndInstallNativeInvoked &&
      !isMacInstallerReady() &&
      !this.updateInstallCommitted
    )
  }
}
