import type { UpdateInfo } from 'electron-updater'
import { readManifestDaemonProtocolVersion } from '../../../shared/updater/daemon-protocol-downgrade'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { publicMacManifestProblem, type PublicMacRelease } from './public-mac-release'
import { updateInfoDaemonProtocolError } from './updater-daemon-protocol-hold'

export const PUBLIC_LOOKUP_FAILURE_COPY = {
  'no-stable': 'GitHub has no published stable Knotport release to check.',
  unsupported: 'Public Knotport updates are currently available for Apple silicon Macs.',
  'missing-installer': 'The latest stable Knotport release has no matching installer for this Mac.',
  'rate-limit': 'GitHub rate limit reached. Try again in a few minutes.',
  timeout: 'The GitHub release check timed out. Try again later.',
  unreachable: 'Could not check the official Knotport releases on GitHub. Try again later.'
}

export function manifestFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (/timeout|timed out/i.test(message)) {
    return 'manifest-timeout'
  }
  if (/yaml|parse|invalid update info/i.test(message)) {
    return 'manifest-parse'
  }
  return 'manifest-fetch'
}

/** Why this release cannot be installed from here, or null when it can. */
export function publicMacInstallProblem(
  release: PublicMacRelease,
  info: UpdateInfo | undefined,
  offered: boolean
): string | null {
  const problem = publicMacManifestProblem(release, info)
  if (problem || !info) {
    return problem
  }
  if (readManifestDaemonProtocolVersion(info) === null) {
    return 'missing-protocol'
  }
  if (updateInfoDaemonProtocolError(info)) {
    return 'protocol-downgrade'
  }
  return offered ? null : 'manifest-withheld'
}

export function publicMacOffer(release: PublicMacRelease, canInstall: boolean): UpdateStatus {
  return {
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
  }
}
