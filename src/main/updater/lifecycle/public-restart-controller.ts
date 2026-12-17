import {
  isMacInstallerReady,
  setMacInstallPreflightInProgress
} from '../mac-install/updater-mac-install'
import { UpdaterRequiredRestart } from './updater-required-restart'
import { PublicUpdateRestart } from './public-update-restart'

export abstract class PublicRestartController extends UpdaterRequiredRestart {
  private readonly publicUpdateRestart = new PublicUpdateRestart(
    () => this.hasRestartBlockingWork(true),
    (version) => {
      if (
        this.currentStatus.state !== 'downloaded' ||
        !this.currentStatus.restartWhenIdle ||
        this.currentStatus.version !== version
      ) {
        this.publicUpdateRestart.cancel()
        return
      }
      this.sendStatus({ ...this.currentStatus, automaticInstallHeld: true, restartWhenIdle: true })
    },
    (version) => {
      if (
        this.currentStatus.state === 'downloaded' &&
        this.currentStatus.restartWhenIdle &&
        this.currentStatus.version === version
      ) {
        this.quitAndInstall('public-update')
      }
    }
  )

  protected hasWorkingPublicUpdateAgents(): boolean {
    return this.teamRestartOptions?.hasWorkingAgents() ?? false
  }

  protected deferPublicUpdateRestart(version: string): void {
    this.sendStatus({ state: 'downloaded', version, restartWhenIdle: true })
    this.publicUpdateRestart.request(version)
  }

  protected startPublicDownloadRestart(version: string): boolean {
    if (this.publicMacRelease?.version !== version) {
      return false
    }
    this.publicMacDownloadVerifiedVersion = version
    this.deferPublicUpdateRestart(version)
    return true
  }

  protected handleRepeatedMacDownload(version: string): boolean {
    // Only the first verified ZIP schedules a restart. A duplicate or late native event cannot.
    if (this.interruptedMacStaging !== version) {
      return this.publicMacDownloadVerifiedVersion === version
    }
    if (isMacInstallerReady(version)) {
      this.interruptedMacStaging = null
      this.publicUpdateRestart.cancel()
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
    }
    return true
  }

  cancelPublicUpdateRestart(): void {
    const version = this.publicMacDownloadVerifiedVersion
    if (version && this.interruptedMacStaging === version && this.macDeferredStagingTimer) {
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    if (version && this.publicMacRelease?.version === version && this.isAwaitingMacStaging()) {
      this.interruptMacStaging(version)
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    if (
      this.currentStatus.state !== 'downloaded' ||
      !this.currentStatus.restartWhenIdle ||
      this.quitAndInstallInProgress
    ) {
      return
    }
    this.publicUpdateRestart.cancel()
    if (this.pendingQuitAndInstallTimer) {
      clearTimeout(this.pendingQuitAndInstallTimer)
      this.pendingQuitAndInstallTimer = null
      setMacInstallPreflightInProgress(false)
    }
    this.sendStatus({ state: 'downloaded', version: this.currentStatus.version })
  }
}
