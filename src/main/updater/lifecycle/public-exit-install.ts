import { app } from 'electron'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { isProcessQuitRequested } from '../../startup/quit/process-quit-request'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { PublicRestartController } from './public-restart-controller'

// Squirrel needs 8-15 s to unpack and verify the ZIP. Past this, leaving wins over installing.
const EXIT_INSTALL_TIMEOUT_MS = 45_000

/**
 * Public Macs hand the ZIP to Squirrel only when an install starts, so an ordinary quit or restart
 * would leave a requested update behind. This runs the install first, then always lets the app leave.
 */
export abstract class PublicExitInstall extends PublicRestartController {
  private leave: (() => void) | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private exitInstallFailedVersion: string | null = null

  /** Returns true when the quit must wait. A second quit is never held. */
  protected holdQuitForPublicInstall(): boolean {
    // Signals, relaunches and uninstall must not wait for an update.
    if (this.leave || isProcessQuitRequested()) {
      return false
    }
    return this.installBeforeLeaving('quit', () => app.quit())
  }

  /** Returns true when the update restarts the app; `restart` runs if the install cannot. */
  installPublicUpdateOnRestart(restart: () => void): boolean {
    return !this.leave && this.installBeforeLeaving('restart', restart)
  }

  private installBeforeLeaving(exit: 'quit' | 'restart', leave: () => void): boolean {
    const version = this.getPendingInstallVersion()
    if (
      UPSTREAM_SERVICES_ENABLED ||
      !version ||
      this.publicMacRelease?.version !== version ||
      this.publicMacDownloadVerifiedVersion !== version ||
      this.exitInstallFailedVersion === version
    ) {
      return false
    }
    const staging = this.isAwaitingMacStaging()
    if (!staging) {
      // After Cancel Restart the update stays downloaded but is no longer requested.
      if (this.currentStatus.state !== 'downloaded' || !this.currentStatus.restartWhenIdle) {
        return false
      }
      this.quitAndInstall('public-update-now')
      if (!this.pendingQuitAndInstallTimer) {
        return false
      }
    }
    this.restartNowVersion = version
    recordUpdaterLifecycle('public_exit_install_started', { version, exit, staging })
    this.leave = leave
    if (exit === 'quit') {
      // MacUpdater then quits after staging, and Squirrel installs without reopening the app.
      this.getAutoUpdater().autoRunAppAfterInstall = false
    }
    this.leaveTimer = setTimeout(() => {
      recordUpdaterLifecycle(
        'public_exit_install_timeout',
        { version, timeoutMs: EXIT_INSTALL_TIMEOUT_MS },
        { level: 'warn' }
      )
      if (this.isAwaitingMacStaging()) {
        this.interruptMacStaging(version)
      } else {
        this.resetQuitForUpdateState()
      }
    }, EXIT_INSTALL_TIMEOUT_MS)
    return true
  }

  protected override commitInFlightInstall(): void {
    super.commitInFlightInstall()
    if (this.updateInstallCommitted) {
      this.clearLeaveTimer()
    }
  }

  // Every abandoned install ends here, so a held exit can never trap the user in the app.
  protected override resetQuitForUpdateState(): void {
    super.resetQuitForUpdateState()
    const leave = this.leave
    if (!leave) {
      return
    }
    this.leave = null
    this.clearLeaveTimer()
    this.getAutoUpdater().autoRunAppAfterInstall = this.updateInstallMode === 'interactive'
    this.exitInstallFailedVersion = this.getPendingInstallVersion()
    recordUpdaterLifecycle('public_exit_install_abandoned', {
      version: this.exitInstallFailedVersion
    })
    // Let the failure path publish its status before windows start closing.
    setTimeout(leave, 0)
  }

  private clearLeaveTimer(): void {
    if (this.leaveTimer) {
      clearTimeout(this.leaveTimer)
      this.leaveTimer = null
    }
  }
}
