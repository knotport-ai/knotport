import { app } from 'electron'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { quitTeardownStartGate } from '../../startup/quit/quit-teardown-start-gate'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS } from './updater-state'
import { recordPublicInstallHandoff } from './public-install-record'
import { PublicRestartController } from './public-restart-controller'

// Squirrel unpacks and verifies the whole signed ZIP, which a busy Mac can take minutes to do.
// Past this, leaving wins over installing.
const EXIT_INSTALL_TIMEOUT_MS = MAC_DEFERRED_STAGING_TIMEOUT_MS

type ExitInstall = { exit: 'quit' | 'restart'; leave: () => void }

/**
 * Public Macs hand the ZIP to Squirrel only when an install starts, so an ordinary quit or restart
 * would leave a downloaded update behind. This runs the install first. What happens to the exit
 * when it cannot install depends on why:
 * - running work, team policy, another instance or a window that cannot answer: the ordinary quit
 *   or restart goes on, with its own prompts, and the update stays ready;
 * - unsaved work, a window the save never covered, or Cancel: the app stays open;
 * - Squirrel failing or not answering once everything is saved: the app leaves without it.
 */
export abstract class PublicExitInstall extends PublicRestartController {
  protected onExitInstallAborted: (() => void) | null = null
  private exitInstall: ExitInstall | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private stayOpen: 'cancelled' | 'save-failed' | null = null
  // The quit that leaves after an install gave up must not hold again; a later quit tries again.
  private leavingAfterAbandonedInstall = false

  protected override isExitInstallHeld(): boolean {
    return this.exitInstall !== null
  }

  protected override keepHeldExitOpen(reason: 'cancelled' | 'save-failed'): void {
    this.stayOpen = this.exitInstall && reason
  }

  /** Squirrel has the update and is closing the app; nothing may restage it or act on its own. */
  private isLeavingToInstall(): boolean {
    return this.quitAndInstallNativeInvoked && !this.isAwaitingMacStaging()
  }

  private isPreparingInstall(): boolean {
    return (
      this.pendingQuitAndInstallTimer !== null ||
      (this.quitAndInstallInProgress && !this.quitAndInstallNativeInvoked)
    )
  }

  /** Returns true when the quit must wait. Quitting again while Squirrel works leaves at once. */
  protected holdQuitForPublicInstall(): boolean {
    const held = this.holdQuitForInstall()
    if (!held) {
      // Work may end while this quit asks about unsaved changes, which must not restart the app instead.
      this.withdrawPublicRestart()
    }
    return held
  }

  private holdQuitForInstall(): boolean {
    const leavingAfterAbandonedInstall = this.leavingAfterAbandonedInstall
    this.leavingAfterAbandonedInstall = false
    // A quit already tearing down must not wait for an update either.
    if (
      leavingAfterAbandonedInstall ||
      this.isLeavingToInstall() ||
      quitTeardownStartGate.hasStarted()
    ) {
      return false
    }
    if (this.exitInstall?.exit === 'quit') {
      if (this.isPreparingInstall()) {
        return true
      }
      this.dropInstallForExit()
      return false
    }
    return this.installBeforeLeaving('quit', () => app.quit())
  }

  /** Returns true when the update restarts the app; `restart` runs if the install cannot. */
  installPublicUpdateOnRestart(restart: () => void): boolean {
    // The restart under way answers this one too; a second relaunch would open the app twice.
    return this.isLeavingToInstall() || this.installBeforeLeaving('restart', restart)
  }

  /** Joins an install that already runs, or starts one. The latest request decides how the app leaves. */
  private installBeforeLeaving(exit: ExitInstall['exit'], leave: () => void): boolean {
    const version = this.getPendingInstallVersion()
    if (
      UPSTREAM_SERVICES_ENABLED ||
      !version ||
      this.publicMacRelease?.version !== version ||
      this.verifiedPublicDownload?.version !== version
    ) {
      return false
    }
    const running = this.isPreparingInstall() || this.isAwaitingMacStaging()
    if (
      !running &&
      // Squirrel may still finish a staging that stopped waiting; restaging now would only delay leaving.
      (this.currentStatus.state !== 'downloaded' || this.interruptedMacStaging === version)
    ) {
      return false
    }
    this.exitInstall = { exit, leave }
    if (!running && !this.startExitInstall(version, exit)) {
      this.exitInstall = null
      return false
    }
    recordUpdaterLifecycle('public_exit_install_started', { version, exit, joined: running })
    // After a quit MacUpdater leaves once staging ends, and Squirrel installs without reopening the app.
    this.getAutoUpdater().autoRunAppAfterInstall = exit === 'restart'
    // The windows stay open while Squirrel verifies the update, so say why.
    this.sendStatus({ state: 'downloaded', version, installing: true }, { force: true })
    this.leaveTimer ??= setTimeout(() => this.leaveWithoutInstall(version), EXIT_INSTALL_TIMEOUT_MS)
    return true
  }

  /** Running work and anything else the gate refuses leave the ordinary quit or restart untouched. */
  private startExitInstall(version: string, exit: ExitInstall['exit']): boolean {
    const hold =
      this.publicInstallHold(version) ?? (this.hasRestartBlockingWork(true) ? 'running-work' : null)
    if (hold) {
      recordUpdaterLifecycle('public_exit_install_deferred', { version, exit, reason: hold })
      return false
    }
    this.quitAndInstall('public-update-exit')
    return this.pendingQuitAndInstallTimer !== null
  }

  private leaveWithoutInstall(version: string): void {
    this.leaveTimer = null
    recordUpdaterLifecycle(
      'public_exit_install_timeout',
      { version, timeoutMs: EXIT_INSTALL_TIMEOUT_MS },
      { level: 'warn' }
    )
    this.stopInstall(version)
  }

  /**
   * The app leaves some other way: macOS shuts down, a signal or relaunch ends the process, or the
   * user quits again. The install, the exit it held and a restart still waiting for work must not
   * act during or after that, however long the exit asks about unsaved changes.
   */
  protected dropInstallForExit(): void {
    if (this.isLeavingToInstall()) {
      return
    }
    this.exitInstall = null
    this.clearLeaveTimer()
    if (this.isPreparingInstall() || this.isAwaitingMacStaging()) {
      this.getAutoUpdater().autoRunAppAfterInstall = this.updateInstallMode === 'interactive'
      this.stopInstall(this.getPendingInstallVersion())
    }
    this.withdrawPublicRestart()
  }

  /** The verified download stays ready, so a later quit or restart can install it. */
  private stopInstall(version: string): void {
    if (this.isAwaitingMacStaging()) {
      // Squirrel may still install it after the exit; the next launch reads which version runs.
      this.interruptMacStaging(version)
    } else {
      this.resetQuitForUpdateState()
    }
    this.sendStatus({ state: 'downloaded', version }, { force: true })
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

  protected override async recordInstallHandoff(version: string): Promise<() => Promise<void>> {
    return this.publicMacRelease
      ? recordPublicInstallHandoff(version)
      : super.recordInstallHandoff(version)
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
    const stayOpen = this.stayOpen
    this.stayOpen = null
    if (!held) {
      return
    }
    this.exitInstall = null
    this.clearLeaveTimer()
    this.getAutoUpdater().autoRunAppAfterInstall = this.updateInstallMode === 'interactive'
    recordUpdaterLifecycle('public_exit_install_abandoned', {
      version: this.getPendingInstallVersion(),
      exit: held.exit,
      stayOpen
    })
    if (stayOpen) {
      this.onExitInstallAborted?.()
      return
    }
    // A restart leaves through a process quit, which is never held.
    this.leavingAfterAbandonedInstall = held.exit === 'quit'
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
