import { rm } from 'node:fs/promises'
import { autoUpdater as nativeUpdater } from 'electron'
import type { UpdateCheckOptions, UpdateSource } from '../../../shared/updater/update-status-types'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { isMacInstallerReady } from '../mac-install/updater-mac-install'
import { publicMacOffer } from '../releases/public-mac-offer'
import type { PublicMacRelease } from '../releases/public-mac-release'
import type { TeamUpdatePolicy } from '../releases/updater-release-policy'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { isRetryableDownloadFailure, PublicBackgroundAttempts } from './public-background-attempts'
import { PublicDownloadOrigin } from './public-download-origin'
import { pinUpdateArchive } from './public-update-archive'
import { AUTO_UPDATE_RETRY_INTERVAL_MS } from './updater-state'

/**
 * Downloads a qualified public release without anyone asking, when updates are set to install.
 * It never restarts Knotport: the update stays ready until a quit, a restart or a click installs it.
 */
export abstract class PublicBackgroundDownload extends PublicDownloadOrigin {
  private readonly backgroundAttempts = new PublicBackgroundAttempts()

  protected override allowsBackgroundDownload(release: PublicMacRelease): boolean {
    return (
      this.isAutomaticDownloadAndInstallEnabled() &&
      this.backgroundAttempts.allows(release.version, release.zip?.sha512 ?? null)
    )
  }

  /** One download per qualified release; a wait or a refusal holds whatever caused the check. */
  protected override startBackgroundDownload(): void {
    const release = this.publicMacRelease
    if (
      release &&
      // The running check starts it with the manifest it just read.
      !this.isRefreshingOffer() &&
      this.currentStatus.state === 'available' &&
      this.currentStatus.publicRelease?.canInstall &&
      // After a refused manifest the next check starts it, not a changed setting.
      this.isOfferVerified() &&
      this.allowsBackgroundDownload(release)
    ) {
      this.downloadUpdate(true)
    }
  }

  protected override async checkPublicRelease(
    team: TeamUpdatePolicy | undefined,
    options?: UpdateCheckOptions,
    manual = true
  ): Promise<void> {
    if (manual) {
      this.backgroundAttempts.reset()
    }
    return super.checkPublicRelease(team, options, manual)
  }

  /** The check that ends a wait re-verifies the manifest first, so it runs as soon as the wait does. */
  protected override getRoutineCheckDelay(): number {
    const routine = super.getRoutineCheckDelay()
    const version = this.publicMacRelease?.version
    const waiting = version ? this.backgroundAttempts.remainingMs(version) : 0
    return waiting > 0 ? Math.min(routine, waiting) : routine
  }

  private isBackgroundDownloadRunning(): boolean {
    return (
      !UPSTREAM_SERVICES_ENABLED &&
      this.automaticDownloadVersion !== null &&
      this.currentStatus.state === 'downloading'
    )
  }

  // The rejected download decides between a quiet retry and a failure, not the event just before it.
  protected override shouldHandleUpdaterErrorEvent(): boolean {
    return !this.isBackgroundDownloadRunning() && super.shouldHandleUpdaterErrorEvent()
  }

  /** Update and restart, pressed while the same archive already downloads without a restart. */
  protected takeOverDownload(): boolean {
    if (
      UPSTREAM_SERVICES_ENABLED ||
      this.currentStatus.state !== 'downloading' ||
      !this.pendingPublicDownload ||
      this.pendingPublicDownload.downloadIntent === 'explicit-restart'
    ) {
      return false
    }
    this.requestPublicRestart()
    const { automaticDownload: _automatic, ...status } = this.currentStatus
    this.sendStatus(status)
    return true
  }

  protected failDownload(
    version: string,
    error: unknown,
    source: 'release' | UpdateSource = 'release'
  ): void {
    this.downloadInFlight = false
    const message = error instanceof Error ? error.message : String(error)
    if (source === 'local') {
      this.sendLocalBuildErrorAndRestore(message)
    } else if (!this.settleBackgroundFailure(version, error)) {
      this.sendErrorStatus(message)
      if (this.isRequiredTeamUpdate(version)) {
        this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_RETRY_INTERVAL_MS)
      }
    }
  }

  protected override refuseDownloadedArchive(version: string): void {
    this.verifiedFeedDigest = null
    recordUpdaterLifecycle('public_download_digest_mismatch', { version }, { level: 'warn' })
    this.failDownload(
      version,
      new Error('The downloaded update is not the release Knotport checked (SHA-512 mismatch).')
    )
  }

  /**
   * The last read of the file: Squirrel then gets a feed that serves exactly the bytes checked here.
   * Anything else on disk is refused. A held quit or restart then leaves without the update.
   */
  protected override async pinInstallArchive(version: string): Promise<boolean> {
    if (!this.publicMacRelease || isMacInstallerReady()) {
      return true
    }
    const download = this.verifiedPublicDownload
    const ended = this.installEnd.signal
    if (!download) {
      return false
    }
    try {
      const feed = await pinUpdateArchive(download.file, download.digest, ended)
      if (ended.aborted) {
        return false
      }
      nativeUpdater.setFeedURL(feed)
      return true
    } catch (error) {
      if (!ended.aborted) {
        await this.refuseInstallArchive(version, download.file, error)
      }
      return false
    }
  }

  private async refuseInstallArchive(version: string, file: string, error: unknown): Promise<void> {
    recordUpdaterLifecycle(
      'public_install_archive_refused',
      { version, errorType: error instanceof Error ? error.name : typeof error },
      { level: 'warn' }
    )
    this.verifiedPublicDownload = null
    const ended = this.installEnd.signal
    // While the file exists, electron-updater answers the next download with it, unread.
    await rm(file, { force: true }).catch(() => {})
    if (!ended.aborted) {
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
    } else if (
      this.currentStatus.state !== 'downloaded' ||
      this.currentStatus.version !== version
    ) {
      return
    }
    // Whoever ended the install meanwhile left this update shown as ready, which it is not.
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      message: this.withInstallFailureCause(
        'The downloaded update is missing or has changed, so it was not installed. Download it again.',
        error
      )
    })
  }

  /** Returns false when someone is waiting for this download and must see the failure. */
  private settleBackgroundFailure(version: string, error: unknown): boolean {
    if (UPSTREAM_SERVICES_ENABLED || this.automaticDownloadVersion !== version) {
      return false
    }
    this.pendingPublicDownload = null
    if (!this.isAutomaticDownloadAndInstallEnabled()) {
      this.returnToOffer(version)
      return true
    }
    if (isRetryableDownloadFailure(error)) {
      const delayMs = this.backgroundAttempts.recordNetworkFailure(version)
      recordUpdaterLifecycle('public_background_download_retry', { version, delayMs })
      this.returnToOffer(version)
      this.scheduleAutomaticUpdateCheck(delayMs)
      return true
    }
    this.backgroundAttempts.refuse(version, this.publicMacRelease?.zip?.sha512 ?? null)
    const message = error instanceof Error ? error.message : String(error)
    recordUpdaterLifecycle('public_background_download_refused', { version }, { level: 'warn' })
    this.sendStatus({ state: 'error', version, message, failurePhase: 'download' })
    return true
  }

  protected override publishBackgroundDownload(version: string): void {
    if (this.isAutomaticDownloadAndInstallEnabled()) {
      super.publishBackgroundDownload(version)
    } else {
      this.withdrawBackgroundDownload(version)
    }
  }

  /** Applies a changed update mode, after re-arming so a stale offer is checked again first. */
  applyAutomaticUpdatesSetting(): void {
    if (!UPSTREAM_SERVICES_ENABLED && !this.isAutomaticDownloadAndInstallEnabled()) {
      this.stopBackgroundDownloads()
    }
    if (!this.areBackgroundUpdateChecksEnabled()) {
      this.clearAutomaticUpdateTimers()
      return
    }
    if (this.autoUpdaterInitialized) {
      this.armAutomaticUpdateSchedules()
    }
    if (!UPSTREAM_SERVICES_ENABLED) {
      if (this.currentStatus.state === 'available' && !this.isOfferVerified()) {
        this.runBackgroundUpdateCheck()
      }
      this.startBackgroundDownload()
    }
  }

  /** Updates no longer install by themselves: stop retrying and drop a download nobody asked for. */
  private stopBackgroundDownloads(): void {
    this.backgroundAttempts.reset()
    const version = this.automaticDownloadVersion
    const status = this.currentStatus
    if (version === null) {
      return
    }
    if (status.state === 'available') {
      this.returnToOffer(version)
    } else if (
      status.state === 'downloaded' &&
      this.verifiedPublicDownload?.downloadIntent === 'background' &&
      !this.pendingQuitAndInstallTimer &&
      !this.quitAndInstallInProgress &&
      // Squirrel installs what it already staged whenever Knotport exits.
      this.interruptedMacStaging === null &&
      !isMacInstallerReady()
    ) {
      this.withdrawBackgroundDownload(version)
    }
  }

  private withdrawBackgroundDownload(version: string): void {
    recordUpdaterLifecycle('public_background_download_withdrawn', { version })
    this.verifiedPublicDownload = null
    this.returnToOffer(version)
  }

  /** Offers the release again. Only the setting that notifies may raise the card for it. */
  private returnToOffer(version: string): void {
    if (this.getEffectiveAutomaticUpdateMode() === 'notify') {
      this.automaticDownloadVersion = null
    }
    const release = this.publicMacRelease
    this.sendStatus(
      release?.version === version ? publicMacOffer(release, true) : { state: 'idle' }
    )
  }
}
