import { heldNewerDaemonGenerations } from '../../daemon/providers/routing/daemon-newer-protocol-hold'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { holdWorkIntake } from '../../startup/quit/work-intake-hold'
import type { PublicMacRelease } from '../releases/public-mac-release'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { isVerifiedPublicDownload } from './public-verified-download'
import { UpdaterRequiredRestart } from './updater-required-restart'
import type { UpdateInstallTrigger } from './updater-state'

// Checking, pausing servers, saving and recording must all end by then. Squirrel has its own limit.
const INSTALL_PREPARE_TIMEOUT_MS = 120_000

type PublicInstallHold =
  | 'cancelled'
  | 'download-changed'
  | 'updates-off'
  | 'terminal-service'
  | 'timed-out'
  | 'unsaved-window'

/** A newer Knotport may have left a terminal service running that this release could not reach. */
function keepsTerminalService(release: PublicMacRelease | null): boolean {
  const target = release?.daemonProtocolVersion
  return (
    target !== undefined &&
    target >= PROTOCOL_VERSION &&
    heldNewerDaemonGenerations().protocols.every((protocol) => protocol <= target)
  )
}

/**
 * Everything a public Mac install must still be true for, read again at every step up to the
 * native handoff. Team policy, WSL moves and running work are read after it, for every install.
 */
export abstract class PublicInstallGate extends UpdaterRequiredRestart {
  private releaseIntake: (() => void) | null = null
  private prepareTimer: ReturnType<typeof setTimeout> | null = null

  /** Until Squirrel has the update, Cancel ends the install at once: no later step or limit can quit. */
  protected cancelPreparingInstall(version: string): void {
    this.stopHeldInstall(version, 'cancelled')
  }

  /** A step that never answers must not hold work, servers or quits any longer than this. */
  protected limitInstallPreparation(version: string): void {
    this.clearPrepareTimer()
    this.prepareTimer = setTimeout(() => {
      this.prepareTimer = null
      if (!this.quitAndInstallNativeInvoked) {
        this.stopHeldInstall(version, 'timed-out')
      }
    }, INSTALL_PREPARE_TIMEOUT_MS)
  }

  private clearPrepareTimer(): void {
    if (this.prepareTimer) {
      clearTimeout(this.prepareTimer)
      this.prepareTimer = null
    }
  }

  protected publicInstallHold(version: string): PublicInstallHold | null {
    const download = this.verifiedPublicDownload
    if (!isVerifiedPublicDownload(download, this.publicMacRelease, version)) {
      return 'download-changed'
    }
    if (
      this.isExitInstallHeld() &&
      download.downloadIntent === 'background' &&
      !this.isAutomaticDownloadAndInstallEnabled()
    ) {
      return 'updates-off'
    }
    if (!keepsTerminalService(this.publicMacRelease)) {
      return 'terminal-service'
    }
    return this.savedWindows?.covered() === false ? 'unsaved-window' : null
  }

  protected override canProceedWithInstall(
    version: string,
    trigger: UpdateInstallTrigger
  ): boolean {
    if (trigger !== 'public-update') {
      return super.canProceedWithInstall(version, trigger)
    }
    const hold = this.publicInstallHold(version)
    if (hold) {
      this.stopHeldInstall(version, hold)
      return false
    }
    if (!super.canProceedWithInstall(version, trigger)) {
      return false
    }
    // From the first pass to the exit, or until the install gives up.
    this.releaseIntake ??= holdWorkIntake()
    return true
  }

  private stopHeldInstall(version: string, hold: PublicInstallHold): void {
    const held = this.isExitInstallHeld()
    // The save never asked a window that opened after it, so leaving could drop its work.
    const stays = hold === 'cancelled' || hold === 'unsaved-window'
    if (stays) {
      this.keepHeldExitOpen(hold === 'cancelled' ? 'cancelled' : 'save-failed')
    }
    const leaving = held && !stays
    recordUpdaterLifecycle('public_install_held', { version, reason: hold, leaving })
    this.resetQuitForUpdateState()
    this.sendToMainWindow('updater:quitAndInstallAborted')
    if (hold === 'cancelled' || leaving) {
      this.sendStatus({ state: 'downloaded', version }, { force: true })
      return
    }
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      retryAction: 'install',
      ...updaterCodedMessage(
        hold === 'terminal-service' ? 'daemonProtocolDowngrade' : 'automaticInstallCheckpointFailed'
      )
    })
  }

  protected override resetQuitForUpdateState(): void {
    this.clearPrepareTimer()
    this.releaseIntake?.()
    this.releaseIntake = null
    super.resetQuitForUpdateState()
  }
}
