import type {
  BrowserCookieImportResult,
  BrowserSessionProfile
} from '../../../shared/browser/workspaces/browser-workspace-types'
import type { GoogleCookieClearLocalTarget } from '../../../shared/browser/cookies/browser-google-cookie-clear'
import { bindRoutePartition } from './client-route/browser-client-route-cookie-import'
import { browserSessionRegistry } from '../sessions/profiles/browser-session-registry'
import { prepareBrowserProfilePartition } from '../sessions/profiles/browser-profile-partition-readiness'
import { getPairedRuntimeBrowserClientRouteIdentity } from '../client-hosts/lifecycle/paired-runtime-browser-client-host-state'
import { restoreBrowserRoutePartitionSessionCookies } from './session-restore/browser-session-cookie-route-restore'
import {
  routeSnapshotPath,
  snapshotPath
} from './session-restore/browser-session-cookie-snapshot-file'

export function googleCookieClearLocalTarget(
  profileId: string,
  environmentId: string | null
): GoogleCookieClearLocalTarget | null {
  const identity = environmentId ? getPairedRuntimeBrowserClientRouteIdentity(environmentId) : null
  if (environmentId && !identity) {
    return null
  }
  const profile = browserSessionRegistry.getProfile(profileId)
  if (!profile) {
    throw new Error('Browser profile not found')
  }
  return {
    profileId,
    environmentId,
    partition: identity ? bindRoutePartition(identity, profileId) : profile.partition,
    routeIdentity: identity ? JSON.stringify(identity) : null
  }
}

export async function clearGoogleCookiesForLocalTarget(target: GoogleCookieClearLocalTarget) {
  const current = googleCookieClearLocalTarget(target.profileId, target.environmentId)
  if (
    !current ||
    current.partition !== target.partition ||
    current.routeIdentity !== target.routeIdentity
  ) {
    throw new Error('The browser profile connection changed. Try again.')
  }
  const route = target.environmentId
    ? getPairedRuntimeBrowserClientRouteIdentity(target.environmentId)
    : null
  const profile = browserSessionRegistry.getProfile(target.profileId)
  if (!profile) {
    throw new Error('Browser profile not found')
  }
  // Restore saved cookies before clearing, so a later restore cannot undo the clear.
  await (target.environmentId
    ? restoreBrowserRoutePartitionSessionCookies(target.partition)
    : prepareBrowserProfilePartition(profile))
  const { clearGoogleCookiesFromPartition } = await import('./browser-google-cookie-clear')
  return clearGoogleCookiesFromPartition(
    target.partition,
    () => {
      if (
        browserSessionRegistry.getProfile(target.profileId)?.partition !== profile.partition ||
        (target.environmentId &&
          getPairedRuntimeBrowserClientRouteIdentity(target.environmentId) !== route)
      ) {
        throw new Error('The browser profile connection changed. Try again.')
      }
    },
    target.environmentId ? routeSnapshotPath(target.partition) : snapshotPath(target.profileId)
  )
}

export function retainLocalGoogleCookieClearTarget(
  result: Extract<BrowserCookieImportResult, { ok: true }>,
  profile: BrowserSessionProfile,
  profileId: string
): BrowserCookieImportResult {
  return {
    ...result,
    profileId,
    googleCookieClearTarget: {
      label: profile.label,
      local: {
        profileId: profile.id,
        environmentId: null,
        partition: profile.partition,
        routeIdentity: null
      }
    }
  }
}
