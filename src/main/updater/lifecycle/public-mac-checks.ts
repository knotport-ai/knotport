import { app, net } from 'electron'
import type { UpdateCheckOptions } from '../../../shared/updater/update-status-types'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import {
  releaseSelectionPolicy,
  sameTeamUpdatePolicy,
  type TeamUpdatePolicy
} from '../releases/updater-release-policy'
import { updateInfoDaemonProtocolError } from '../releases/updater-daemon-protocol-hold'
import { UpdaterScheduling } from './updater-scheduling'
import { AUTO_UPDATE_CHECK_INTERVAL_MS } from './updater-state'
import { isMacInstallRequested } from '../mac-install/updater-mac-install'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { readManifestDaemonProtocolVersion } from '../../../shared/updater/daemon-protocol-downgrade'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import {
  supportsPublicMacRelease,
  checkPublicMacRelease,
  matchesPublicMacUpdate
} from '../releases/public-mac-release'
import { getUnsupportedSystemUpdate } from '../releases/updater-system-requirement'

export abstract class PublicMacChecks extends UpdaterScheduling {
  protected publicManualCheck = false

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
      !['idle', 'not-available', 'error'].includes(this.currentStatus.state)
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
    this.publicManualCheck = manual
    const fail = (message: string): void => {
      if (!this.publicManualCheck) {
        this.sendStatus({ state: 'idle' })
        this.scheduleAutomaticUpdateCheck(this.getAutomaticRetryInterval())
        return
      }
      this.sendStatus({ state: 'error', message, userInitiated: this.publicManualCheck })
    }
    if (
      this.updateInstallMode !== 'interactive' ||
      options?.localBuild ||
      options?.targetTag ||
      options?.includePrerelease ||
      options?.includePerfPrerelease ||
      (team?.updateChannel ?? options?.channel ?? 'stable') !== 'stable'
    ) {
      fail('This update check is available for public stable desktop releases only.')
      return
    }
    const installed = app.getVersion()
    this.clearAvailableUpdateContext()
    this.delayedUpdate = null
    this.sendStatus({ state: 'checking', userInitiated: this.publicManualCheck })
    const result = await checkPublicMacRelease(
      installed,
      process.platform,
      process.arch,
      (url, init) => net.fetch(url, init)
    )
    if (result.kind === 'current' || result.kind === 'available') {
      this.recordCompletedUpdateCheck()
      this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS)
    }
    if (result.kind === 'current') {
      this.sendStatus({ state: 'not-available', userInitiated: this.publicManualCheck })
      return
    }
    if (result.kind !== 'available') {
      const copy = {
        'no-stable': 'GitHub has no published stable Knotport release to check.',
        unsupported: 'Public Knotport updates are currently available for Apple silicon Macs.',
        'missing-installer':
          'The latest stable Knotport release has no matching installer for this Mac.',
        'rate-limit': 'GitHub rate limit reached. Try again in a few minutes.',
        unreachable: 'Could not check the official Knotport releases on GitHub. Try again later.'
      }
      fail(copy[result.kind])
      return
    }

    const { release } = result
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

    let canInstall = false
    if (release.zip && this.autoUpdaterInitialized && !this.publicMacNativeInstallFailed) {
      try {
        // Pin to the exact release before asking Electron to parse its manifest. No download on check.
        const updater = this.getAutoUpdater()
        updater.allowPrerelease = false
        updater.disableDifferentialDownload = true
        this.pinTeamApprovedReleaseFeed(release.feedUrl, team, [`v${release.version}`])
        const checked = await updater.checkForUpdates()
        const info = checked?.updateInfo
        const unsupportedSystemUpdate = getUnsupportedSystemUpdate(info, installed)
        if (info?.version === release.version && unsupportedSystemUpdate) {
          this.sendStatus({
            state: 'not-available',
            userInitiated: this.publicManualCheck,
            unsupportedSystemUpdate
          })
          return
        }
        canInstall = Boolean(
          checked?.isUpdateAvailable &&
          info &&
          matchesPublicMacUpdate(release, info) &&
          readManifestDaemonProtocolVersion(info) !== null &&
          !updateInfoDaemonProtocolError(info)
        )
      } catch {
        // The verified DMG remains available if the in-app feed fails or is still publishing.
      }
    }
    if (!this.publicManualCheck && !this.areBackgroundUpdateChecksEnabled()) {
      this.sendStatus({ state: 'idle' })
      return
    }
    if (!sameTeamUpdatePolicy(team, this.getTeamUpdatePolicy?.())) {
      fail(updaterCodedMessage('teamUpdatePolicy').message)
      return
    }
    this.availableVersion = canInstall ? release.version : null
    this.availableReleaseUrl = release.releaseUrl
    this.publicMacRelease = release
    this.sendStatus({
      state: 'available',
      version: release.version,
      releaseUrl: release.releaseUrl,
      changelog: release.summary
        ? {
            release: {
              title: `Knotport v${release.version}`,
              description: release.summary,
              releaseNotesUrl: release.releaseUrl
            },
            releasesBehind: null
          }
        : null,
      publicRelease: { installerUrl: release.installerUrl, canInstall }
    })
  }
}
