import { app } from 'electron'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { isProcessQuitRequested } from '../../startup/quit/process-quit-request'
import { quitTeardownStartGate } from '../../startup/quit/quit-teardown-start-gate'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS } from './updater-state'
import { PublicRestartController } from './public-restart-controller'

// Squirrel unpacks and verifies the whole signed ZIP, which a busy Mac can take minutes to do.
// Past this, leaving wins over installing.
const EXIT_INSTALL_TIMEOUT_MS = MAC_DEFERRED_STAGING_TIMEOUT_MS

type ExitInstall = { exit: 'quit' | 'restart'; leave: () => void }

/**
 * Public Macs hand the ZIP to Squirrel only when an install starts, so an ordinary quit or restart
 * would leave a downloaded update behind. This runs the install first, then always lets the app leave.
 * Cancel restart only stops the restart that waits for work: quitting or restarting still installs.
 */
export abstract class PublicExitInstall extends PublicRestartController {
  private exitInstall: ExitInstall | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  // The quit that leaves after an install gave up must not hold again; a later quit tries again.
  private leavingAfterAbandonedInstall = false

  /** Returns true when the quit must wait. A second quit is never held. */
  protected holdQuitForPublicInstall(): boolean {
    const leavingAfterAbandonedInstall = this.leavingAfterAbandonedInstall
    this.leavingAfterAbandonedInstall = false
    // Signals, relaunches and uninstall must not wait for an update, nor may a quit already tearing down.
    if (
      leavingAfterAbandonedInstall ||
      this.exitInstall ||
      isProcessQuitRequested() ||
      quitTeardownStartGate.hasStarted()
    ) {
      return false
    }
    return this.installBeforeLeaving('quit', () => app.quit())
  }

  /** Returns true when the update restarts the app; `restart` runs if the install cannot. */
  installPublicUpdateOnRestart(restart: () => void): boolean {
    return !this.exitInstall && this.installBeforeLeaving('restart', restart)
  }

  private installBeforeLeaving(exit: ExitInstall['exit'], leave: () => void): boolean {
    const version = this.getPendingInstallVersion()
    if (
      UPSTREAM_SERVICES_ENABLED ||
      !version ||
      this.publicMacRelease?.version !== version ||
      this.publicMacDownloadVerifiedVersion !== version
    ) {
      return false
    }
    const staging = this.isAwaitingMacStaging()
    if (!staging) {
      // Squirrel may still finish a staging that stopped waiting; restaging now would only delay leaving.
      if (this.currentStatus.state !== 'downloaded' || this.interruptedMacStaging === version) {
        return false
      }
      this.quitAndInstall('public-update-now')
      if (!this.pendingQuitAndInstallTimer) {
        return false
      }
    }
    this.restartNowVersion = version
    recordUpdaterLifecycle('public_exit_install_started', { version, exit, staging })
    this.exitInstall = { exit, leave }
    if (exit === 'quit') {
      // MacUpdater then quits after staging, and Squirrel installs without reopening the app.
      this.getAutoUpdater().autoRunAppAfterInstall = false
    }
    // The windows stay open while Squirrel verifies the update, so say why.
    this.sendStatus({ state: 'downloaded', version, installing: true }, { force: true })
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
      // The verified download stays ready, so a later quit or restart can install it.
      this.sendStatus({ state: 'downloaded', version }, { force: true })
    }, EXIT_INSTALL_TIMEOUT_MS)
    return true
  }

  // A held exit names itself, so the renderer can say the app is installing rather than restarting.
  protected override sendStatus(status: UpdateStatus, options?: { force?: boolean }): void {
    super.sendStatus(
      this.exitInstall && status.state === 'downloaded' && status.installing
        ? { ...status, exitInstall: this.exitInstall.exit }
        : status,
      options
    )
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
    const held = this.exitInstall
    if (!held) {
      return
    }
    this.exitInstall = null
    this.clearLeaveTimer()
    this.getAutoUpdater().autoRunAppAfterInstall = this.updateInstallMode === 'interactive'
    // A restart leaves through a process quit, which is never held.
    this.leavingAfterAbandonedInstall = held.exit === 'quit'
    recordUpdaterLifecycle('public_exit_install_abandoned', {
      version: this.getPendingInstallVersion()
    })
    // Let the failure path publish its status before windows start closing.
    setTimeout(held.leave, 0)
  }

  private clearLeaveTimer(): void {
    if (this.leaveTimer) {
      clearTimeout(this.leaveTimer)
      this.leaveTimer = null
    }
  }
}
