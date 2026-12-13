import { session } from 'electron'
import { KNOTPORT_BROWSER_BLANK_URL } from '../../../../shared/browser/browser-blank-page'
import { browserSessionRegistry } from '../../sessions/profiles/browser-session-registry'
import { isLocalSshBrowserPartition } from '../../routing/local-host-partitions/local-ssh-browser-partitions'
import { browserRouteSessionRegistry } from '../../routing/sessions/browser-route-session-runtime'
import { linkBrowserExtensionsToRouteSession } from './browser-extension-route-sessions'
import { whenBrowserExtensionsStartFor } from './browser-extension-page-start'
import {
  getAttachedBrowserExtensionProfileId,
  getBrowserExtensionSessionForProfile
} from './browser-extension-session-loader'
import { isBrowserExtensionSupportEnabled } from '../browser-extension-support'
import { observeDeferredBrowserExtensionContents } from '../browser-extension-startup'
import { notifyBrowserExtensionActionsChanged } from '../actions/browser-extension-action-registry'

let pendingDeferredExtensionProfile: { hostId: number; profileId: string } | null = null
const deferredExtensionProfileByGuest = new WeakMap<Electron.WebContents, string>()

/** Extensions load with allowFileAccess: false and never intercept local file: or blank pages, so defer startup past first paint. */
export function shouldDeferBrowserExtensionsForInitialUrl(url: string): boolean {
  return url === 'about:blank' || url === KNOTPORT_BROWSER_BLANK_URL || /^file:/i.test(url)
}

/** Defers extension attach for a will-attach-webview guest when its initial URL is file: or blank and the profile has not attached yet. */
export function deferBrowserExtensionsForWillAttach(
  hostId: number,
  profileId: string,
  initialTargetUrl: string | null
): boolean {
  if (
    initialTargetUrl === null ||
    !shouldDeferBrowserExtensionsForInitialUrl(initialTargetUrl) ||
    getBrowserExtensionSessionForProfile(profileId) !== null
  ) {
    return false
  }
  const pending = { hostId, profileId }
  pendingDeferredExtensionProfile = pending
  queueMicrotask(() => {
    if (pendingDeferredExtensionProfile === pending) {
      pendingDeferredExtensionProfile = null
    }
  })
  return true
}

/** Binds a deferred extension profile queued in will-attach-webview to the newly created webview guest. */
export function associateDeferredBrowserExtensionGuest(guest: Electron.WebContents): void {
  if (
    pendingDeferredExtensionProfile &&
    guest.hostWebContents?.id === pendingDeferredExtensionProfile.hostId
  ) {
    deferredExtensionProfileByGuest.set(guest, pendingDeferredExtensionProfile.profileId)
    pendingDeferredExtensionProfile = null
  }
}

/** Starts deferred extension attach for a guest bound in associateDeferredBrowserExtensionGuest. */
export function startDeferredBrowserExtensionAttach(guest: Electron.WebContents): void {
  const profileId = deferredExtensionProfileByGuest.get(guest)
  if (profileId) {
    deferredExtensionProfileByGuest.delete(guest)
    scheduleDeferredBrowserExtensionAttach(guest, profileId)
  }
}

/** Attaches profile extensions once a file: or blank guest finishes its first load (or navigates to web). */
export function scheduleDeferredBrowserExtensionAttach(
  guest: Electron.WebContents,
  profileId: string
): () => void {
  let settled = false
  const cleanup = (): void => {
    guest.off('did-finish-load', attach)
    guest.off('did-fail-load', onFailLoad)
    guest.off('did-start-navigation', onNavigation)
    guest.off('destroyed', dispose)
  }
  const dispose = (): void => {
    if (settled) {
      return
    }
    settled = true
    cleanup()
  }
  const attach = (): void => {
    if (settled) {
      return
    }
    settled = true
    cleanup()
    if (guest.isDestroyed()) {
      return
    }
    browserSessionRegistry.attachExtensions(profileId)
    observeDeferredBrowserExtensionContents(guest)
    notifyBrowserExtensionActionsChanged(profileId)
  }
  const onFailLoad = (
    _event: Electron.Event,
    _errorCode: number,
    _errorDescription: string,
    _validatedUrl: string,
    isMainFrame: boolean
  ): void => {
    if (isMainFrame) {
      attach()
    }
  }
  const onNavigation = (
    details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
  ): void => {
    if (
      details.isMainFrame &&
      !details.isSameDocument &&
      !shouldDeferBrowserExtensionsForInitialUrl(details.url)
    ) {
      attach()
    }
  }
  guest.once('did-finish-load', attach)
  guest.on('did-fail-load', onFailLoad)
  guest.on('did-start-navigation', onNavigation)
  guest.once('destroyed', dispose)
  return dispose
}

/**
 * Starts the extensions a page in this partition runs and resolves once a page there may be
 * created, as a browser restores tabs only after the profile's extensions load: a request in flight
 * when a webRequest extension loads is dropped by Electron, so the page must not exist before then.
 * Resolves at once when nothing is starting, or when `initialUrl` defers extension attach past first load.
 */
export function whenBrowserPartitionReadyForPage(
  partition: string,
  initialUrl?: string
): Promise<void> {
  if (
    !isBrowserExtensionSupportEnabled() ||
    (initialUrl !== undefined && shouldDeferBrowserExtensionsForInitialUrl(initialUrl))
  ) {
    return Promise.resolve()
  }
  // Attached already (every page but a profile's first): no lookup over every saved profile.
  const attached = getAttachedBrowserExtensionProfileId(partition)
  if (attached) {
    return whenBrowserExtensionsStartFor(attached) ?? Promise.resolve()
  }
  const profileId =
    browserSessionRegistry.profileIdForPartition(partition) ??
    (browserRouteSessionRegistry.isAllowedPartition(partition) ||
    isLocalSshBrowserPartition(partition)
      ? linkBrowserExtensionsToRouteSession(session.fromPartition(partition))
      : null)
  if (!profileId) {
    return Promise.resolve()
  }
  browserSessionRegistry.attachExtensions(profileId)
  return whenBrowserExtensionsStartFor(profileId) ?? Promise.resolve()
}
