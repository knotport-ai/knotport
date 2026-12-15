import { setMacInstallPreflightInProgress } from '../mac-install/updater-mac-install'
import { UpdaterRequiredRestart } from './updater-required-restart'
import { PublicUpdateRestart } from './public-update-restart'

export abstract class PublicRestartController extends UpdaterRequiredRestart {
  private readonly publicUpdateRestart = new PublicUpdateRestart(
    () => this.hasRestartBlockingWork(true),
    (version) => {
      if (this.currentStatus.state !== 'downloaded' || this.currentStatus.version !== version) {
        this.publicUpdateRestart.cancel()
        return
      }
      this.sendStatus({ ...this.currentStatus, automaticInstallHeld: true, restartWhenIdle: true })
    },
    (version) => {
      if (this.currentStatus.state === 'downloaded' && this.currentStatus.version === version) {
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

  cancelPublicUpdateRestart(): void {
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
