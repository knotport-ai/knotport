import { app, net } from 'electron'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import {
  releaseSelectionPolicy,
  sameTeamUpdatePolicy,
  type TeamUpdatePolicy
} from '../releases/updater-release-policy'
import { UpdaterScheduling } from './updater-scheduling'
import { PublicMacCheckCadence } from './public-mac-check-cadence'
import { isMacInstallRequested } from '../mac-install/updater-mac-install'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import { supportsPublicMacRelease } from '../releases/public-mac-release'
import {
  manifestFailure,
  PUBLIC_LOOKUP_FAILURE_COPY,
  publicMacInstallProblem,
  publicMacOffer
} from '../releases/public-mac-offer'
import { getUnsupportedSystemUpdate } from '../releases/updater-system-requirement'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'

/** A background look behind an offer that stays on screen. */
type OfferRefresh = {
  offer: Extract<UpdateStatus, { state: 'available' }>
  /** The feed now points at a newer release, so the offered one can no longer be downloaded. */
  feedMoved: boolean
  downloadRequested: boolean
}

export abstract class PublicMacChecks extends UpdaterScheduling {
  private readonly publicCadence = new PublicMacCheckCadence()
  private offerRefresh: OfferRefresh | null = null
  protected publicManualCheck = false

  protected abstract downloadUpdate(automatic?: boolean): void

  protected override getRoutineCheckDelay(): number {
    return UPSTREAM_SERVICES_ENABLED
      ? super.getRoutineCheckDelay()
      : this.publicCadence.routineDelayMs()
  }

  /** Startup and turning checks back on look right away, unless one just ran. */
  protected armPublicMacChecks(): void {
    if (this.publicCadence.cooledDown()) {
      this.runBackgroundUpdateCheck()
    }
    this.scheduleAutomaticUpdateCheck(this.getRoutineCheckDelay())
  }

  protected checkPublicReleaseOnActivation(): void {
    // Coming back to the window to read a failure must not replace it.
    if (this.currentStatus.state === 'error' && this.currentStatus.failurePhase) {
      return
    }
    if (this.publicCadence.cooledDown()) {
      this.runBackgroundUpdateCheck()
    }
  }

  /** Takes over a download clicked in the moment a newer release replaces the offered one. */
  protected queueDownloadBehindOfferRefresh(): boolean {
    if (!this.offerRefresh?.feedMoved) {
      return false
    }
    this.offerRefresh.downloadRequested = true
    void this.checkPublicRelease(this.getTeamUpdatePolicy?.())
    return true
  }

  protected override runBackgroundUpdateCheck(nudgeId?: string | null): boolean {
    if (UPSTREAM_SERVICES_ENABLED) {
      return super.runBackgroundUpdateCheck(nudgeId)
    }
    if (
      !this.autoUpdaterInitialized ||
      !app.isPackaged ||
      this.updateInstallMode !== 'interactive' ||
      !supportsPublicMacRelease(process.platform, process.arch) ||
      !this.areBackgroundUpdateChecksEnabled() ||
      this.pendingQuitAndInstallTimer ||
      this.quitAndInstallInProgress ||
      isMacInstallRequested() ||
      this.macInstallerStagingVersion !== null ||
      this.downloadInFlight ||
      this.offerRefresh !== null ||
      !['idle', 'not-available', 'error', 'available'].includes(this.currentStatus.state) ||
      // A verified update waiting for another restart attempt must not lose its download.
      (this.currentStatus.state === 'error' && this.currentStatus.retryAction === 'install')
    ) {
      return false
    }
    void this.checkPublicRelease(this.getTeamUpdatePolicy?.(), undefined, false)
    return true
  }

  protected async checkPublicRelease(
    team: TeamUpdatePolicy | undefined,
    options?: UpdateCheckOptions,
    manual = true
  ): Promise<void> {
    if (this.currentStatus.state === 'checking' || this.currentStatus.state === 'downloaded') {
      return
    }
    const running = this.offerRefresh
    if (!running) {
      this.publicManualCheck = manual
    }
    if (
      this.updateInstallMode !== 'interactive' ||
      options?.localBuild ||
      options?.targetTag ||
      options?.includePrerelease ||
      options?.includePerfPrerelease ||
      (team?.updateChannel ?? options?.channel ?? 'stable') !== 'stable'
    ) {
      this.failPublicCheck(
        'This update check is available for public stable desktop releases only.'
      )
      return
    }
    if (running) {
      // The refresh already in flight answers this check, now in view.
      this.publicManualCheck = true
      this.clearAvailableUpdateContext()
      this.sendStatus({ state: 'checking', userInitiated: true })
      return
    }
    const refresh: OfferRefresh | null =
      !manual && this.currentStatus.state === 'available'
        ? { offer: this.currentStatus, feedMoved: false, downloadRequested: false }
        : null
    this.offerRefresh = refresh
    this.publicCadence.recordAttempt()
    if (!refresh) {
      this.clearAvailableUpdateContext()
      this.delayedUpdate = null
      this.sendStatus({ state: 'checking', userInitiated: this.publicManualCheck })
    }
    try {
      await this.lookUpPublicRelease(team, options, refresh)
    } finally {
      if (refresh) {
        this.offerRefresh = null
      }
    }
    if (refresh?.downloadRequested) {
      this.downloadUpdate()
    }
  }

  private failPublicCheck(message: string, offerStands = false): void {
    if (this.publicManualCheck) {
      this.sendStatus({ state: 'error', message, userInitiated: true })
      return
    }
    if (!offerStands) {
      this.sendStatus({ state: 'idle' })
    }
    this.scheduleAutomaticUpdateCheck(this.publicCadence.nextRetryDelayMs())
  }

  private async lookUpPublicRelease(
    team: TeamUpdatePolicy | undefined,
    options: UpdateCheckOptions | undefined,
    refresh: OfferRefresh | null
  ): Promise<void> {
    // A manual check may join a refresh at any await, and then it needs a visible answer.
    const isSilent = (): boolean => refresh !== null && !this.publicManualCheck
    const fail = (message: string): void => this.failPublicCheck(message, isSilent())
    const installed = app.getVersion()
    const result = await this.publicUpdateOrigins.find(installed, (url, init) =>
      net.fetch(url, init)
    )
    if (result.kind === 'current' || result.kind === 'available') {
      this.publicCadence.recordLookup()
      this.recordCompletedUpdateCheck()
      this.scheduleAutomaticUpdateCheck(this.getRoutineCheckDelay())
    }
    if (result.kind !== 'current' && result.kind !== 'available') {
      recordUpdaterLifecycle(
        'public_release_lookup_failed',
        { reason: result.kind, manual: this.publicManualCheck },
        { level: 'warn' }
      )
      fail(PUBLIC_LOOKUP_FAILURE_COPY[result.kind])
      return
    }
    // The offer may have started downloading during the lookup; that download owns the updater now.
    if (isSilent() && (this.currentStatus.state !== 'available' || this.downloadInFlight)) {
      return
    }
    if (result.kind === 'current') {
      this.clearAvailableUpdateContext()
      this.sendStatus({ state: 'not-available', userInitiated: this.publicManualCheck })
      return
    }

    const { release } = result
    const offerInstallable = refresh?.offer.publicRelease?.canInstall === true
    if (isSilent() && offerInstallable && release.version === refresh?.offer.version) {
      return
    }
    const { delayDays, minimumVersion } = releaseSelectionPolicy({
      team,
      version: installed,
      variant: 'default',
      includePrerelease: false,
      ignoreDelay: options?.ignoreUpdateDelay === true,
      getUpdateDelayDays: this.getUpdateDelayDays
    })
    if (minimumVersion && compareAppVersions(release.version, minimumVersion) < 0) {
      fail('The latest public Knotport release does not meet your team’s minimum version.')
      return
    }
    if (delayDays > 0) {
      const availableAt = release.releasedAt + updateDelayDaysToMs(delayDays)
      if (!Number.isFinite(availableAt)) {
        fail('Could not verify the release date required by your update delay.')
        return
      }
      if (availableAt > Date.now()) {
        if (isSilent()) {
          return
        }
        this.delayedUpdate = {
          version: release.version,
          delayDays,
          releasedAt: new Date(release.releasedAt).toISOString(),
          availableAt: new Date(availableAt).toISOString()
        }
        this.sendStatus({ state: 'not-available', userInitiated: this.publicManualCheck })
        return
      }
    }

    let reason: string | null = release.zip
      ? 'updater-uninitialized'
      : `missing-${release.missingAsset ?? 'assets'}`
    if (release.zip && this.autoUpdaterInitialized) {
      if (refresh) {
        refresh.feedMoved = true
      }
      try {
        // Pin to the exact release before asking Electron to parse its manifest. No download on check.
        // Differential downloads reuse the cached previous ZIP and the published blockmaps; the
        // rebuilt archive must still match the manifest's SHA-512, or a full download replaces it.
        const updater = this.getAutoUpdater()
        updater.allowPrerelease = false
        updater.disableDifferentialDownload = false
        this.pinTeamApprovedReleaseFeed(release.feedUrl, team, [`v${release.version}`])
        const checked = await updater.checkForUpdates()
        const info = checked?.updateInfo
        const unsupportedSystemUpdate = getUnsupportedSystemUpdate(info, installed)
        if (info?.version === release.version && unsupportedSystemUpdate) {
          recordUpdaterLifecycle('public_update_unavailable', {
            version: release.version,
            reason: 'unsupported-system',
            retry: false,
            minimumSystemVersion: info.minimumSystemVersion ?? null
          })
          this.clearAvailableUpdateContext()
          this.sendStatus({
            state: 'not-available',
            userInitiated: this.publicManualCheck,
            unsupportedSystemUpdate
          })
          return
        }
        reason = publicMacInstallProblem(release, info, checked?.isUpdateAvailable === true)
      } catch (error) {
        reason = manifestFailure(error)
      }
      if (reason && release.origin === 'cdn') {
        // The CDN's feed did not hold up; with the CDN cooling down, GitHub Releases answers instead.
        this.publicUpdateOrigins.recordCdnFailure(reason)
        return this.lookUpPublicRelease(team, options, refresh)
      }
    }
    if (!this.publicManualCheck && !this.areBackgroundUpdateChecksEnabled()) {
      this.clearAvailableUpdateContext()
      this.sendStatus({ state: 'idle' })
      return
    }
    if (!sameTeamUpdatePolicy(team, this.getTeamUpdatePolicy?.())) {
      if (refresh?.feedMoved) {
        this.clearAvailableUpdateContext()
        this.failPublicCheck(updaterCodedMessage('teamUpdatePolicy').message)
        return
      }
      fail(updaterCodedMessage('teamUpdatePolicy').message)
      return
    }
    const canInstall = reason === null
    const retryIncompleteRelease =
      !canInstall && reason !== 'protocol-downgrade' && reason !== 'updater-uninitialized'
    if (reason) {
      recordUpdaterLifecycle(
        'public_update_unavailable',
        {
          version: release.version,
          reason,
          retry: retryIncompleteRelease,
          manual: this.publicManualCheck
        },
        { level: 'warn' }
      )
    }
    if (retryIncompleteRelease) {
      this.scheduleAutomaticUpdateCheck(this.publicCadence.nextIncompleteReleaseDelayMs())
    } else {
      this.publicCadence.recordCompleteRelease()
    }
    // A release still missing its archive cannot replace one that installs today.
    if (isSilent() && offerInstallable && !release.zip) {
      return
    }
    this.availableVersion = canInstall ? release.version : null
    this.availableReleaseUrl = release.releaseUrl
    this.publicMacRelease = release
    this.sendStatus(publicMacOffer(release, canInstall))
  }
}
