import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'
import { publicMacInstallProblem } from '../releases/public-mac-offer'
import { githubCopyOfPublicRelease } from '../releases/public-mac-release'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { PublicExitInstall } from './public-exit-install'

/**
 * Runs electron-updater's download. A download from the update CDN that fails moves once to
 * GitHub Releases, which must hold the identical archive, and the progress card stays on screen.
 */
export abstract class PublicDownloadOrigin extends PublicExitInstall {
  /** The version whose CDN download is running and could still move to GitHub. */
  private cdnDownloadVersion: string | null = null

  // electron-updater emits `error` just before the download promise rejects. The rejection
  // decides whether the failure moves to GitHub or is reported, so the event leaves it alone.
  protected override shouldHandleUpdaterErrorEvent(): boolean {
    return this.cdnDownloadVersion === null && super.shouldHandleUpdaterErrorEvent()
  }

  /** electron-updater downloads from the last manifest it read, whether or not that was accepted. */
  protected isOfferVerified(): boolean {
    const digest = this.publicMacRelease?.zip?.sha512
    return digest !== undefined && digest === this.verifiedFeedDigest
  }

  /** A click waits for a fresh check when a newer release replaces the offer or its manifest was refused. */
  protected queueDownloadBehindCheck(): boolean {
    if (this.isOfferVerified()) {
      return false
    }
    this.downloadAfterCheck = true
    void this.checkPublicRelease(this.getTeamUpdatePolicy?.())
    return true
  }

  protected runUpdateDownload(version: string, onFailure: (error: unknown) => void): void {
    const release = this.publicMacRelease
    this.cdnDownloadVersion =
      !UPSTREAM_SERVICES_ENABLED && release?.origin === 'cdn' && release.version === version
        ? version
        : null
    this.getAutoUpdater()
      .downloadUpdate()
      .then(
        () => {
          this.cdnDownloadVersion = null
        },
        (error: unknown) => {
          const movable = this.cdnDownloadVersion === version
          this.cdnDownloadVersion = null
          if (!movable || !this.moveDownloadToGitHub(version, error, onFailure)) {
            onFailure(error)
          }
        }
      )
  }

  private moveDownloadToGitHub(
    version: string,
    cdnError: unknown,
    onFailure: (error: unknown) => void
  ): boolean {
    const release = this.publicMacRelease
    if (release?.version !== version || this.currentStatus.state !== 'downloading') {
      return false
    }
    const github = githubCopyOfPublicRelease(release)
    this.publicMacRelease = github
    this.publicUpdateOrigins.recordCdnFailure('download')
    recordUpdaterLifecycle('public_download_moved_to_github', { version })
    // The updater keeps whichever manifest it reads next, so nothing may download until it is accepted.
    this.verifiedFeedDigest = null
    void (async () => {
      let problem: string | null
      try {
        this.pinTeamApprovedReleaseFeed(github.feedUrl, this.getTeamUpdatePolicy?.(), [
          `v${version}`
        ])
        const checked = await this.getAutoUpdater().checkForUpdates()
        problem = publicMacInstallProblem(
          github,
          checked?.updateInfo,
          checked?.isUpdateAvailable === true
        )
      } catch {
        problem = 'manifest-fetch'
      }
      // A newer offer or a dismissal while GitHub was read owns the updater now.
      if (this.publicMacRelease !== github || this.currentStatus.state !== 'downloading') {
        return
      }
      if (problem) {
        recordUpdaterLifecycle('public_download_github_unavailable', { version, problem })
        onFailure(cdnError)
        return
      }
      this.verifiedFeedDigest = github.zip?.sha512 ?? null
      this.runUpdateDownload(version, onFailure)
    })()
    return true
  }
}
