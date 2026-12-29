import type { UpdateInfo } from 'electron-updater'
import { readManifestDaemonProtocolVersion } from '../../../shared/updater/daemon-protocol-downgrade'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import type { DelayedUpdate, UpdateStatus } from '../../../shared/updater/update-status-types'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { publicMacManifestProblem, type PublicMacRelease } from './public-mac-release'
import { updateInfoDaemonProtocolError } from './updater-daemon-protocol-hold'

/** A background look behind an offer that stays on screen. */
export type OfferRefresh = {
  offer: Extract<UpdateStatus, { state: 'available' }>
  /** The feed now points at a newer release, so the offered one can no longer be downloaded. */
  feedMoved: boolean
}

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

/** The release still held back by the update delay, or null once it may be offered. */
export function publicReleaseDelay(
  release: PublicMacRelease,
  delayDays: number
): DelayedUpdate | 'unverifiable' | null {
  if (delayDays <= 0) {
    return null
  }
  const availableAt = release.releasedAt + updateDelayDaysToMs(delayDays)
  if (!Number.isFinite(availableAt)) {
    return 'unverifiable'
  }
  if (availableAt <= Date.now()) {
    return null
  }
  return {
    version: release.version,
    delayDays,
    releasedAt: new Date(release.releasedAt).toISOString(),
    availableAt: new Date(availableAt).toISOString()
  }
}

/** Keeps what the verified manifest said about the archive for the checks that run before installing. */
export function withVerifiedManifest(
  release: PublicMacRelease,
  info: UpdateInfo | undefined
): PublicMacRelease {
  const sha512 = info?.files[0]?.sha512
  return {
    ...release,
    zip: release.zip && { ...release.zip, ...(sha512 ? { sha512 } : {}) },
    daemonProtocolVersion: (info && readManifestDaemonProtocolVersion(info)) ?? undefined
  }
}

export function recordUnavailableRelease(
  version: string,
  reason: string,
  check: { retry: boolean; manual: boolean }
): void {
  recordUpdaterLifecycle(
    'public_update_unavailable',
    { version, reason, ...check },
    { level: 'warn' }
  )
}

/** A quiet offer is one that updates handle by themselves, so it never raises the update card. */
export function publicMacOffer(
  release: PublicMacRelease,
  canInstall: boolean,
  quiet = false
): UpdateStatus {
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
    publicRelease: { installerUrl: release.installerUrl, canInstall },
    ...(quiet ? { automaticDownload: true } : {})
  }
}
