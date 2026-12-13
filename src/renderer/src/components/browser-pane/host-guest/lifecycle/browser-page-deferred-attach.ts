import type { MutableRefObject } from 'react'
import { issueBrowserGuestNavigation } from '../metadata/browser-guest-metadata-cache'
import { takeKagiPrivateInitialNavigation } from '@/lib/kagi-private-initial-navigation'
import { redactKagiSessionToken } from '../../../../../../shared/browser/navigation/browser-url'

type PrefetchedBrowserPageAttach = {
  partition: string
  url: string
  promise: Promise<string>
}

const MAX_PREFETCHED_ATTACHES = 32
const prefetchedAttaches = new Map<string, PrefetchedBrowserPageAttach>()

/**
 * Starts `preparePageAttach` early (e.g. during `createBrowserTab`) so main's token minting
 * overlaps with React mounting the pane and creating `<webview>`.
 */
export function prefetchBrowserPageAttach({
  browserPageId,
  partition,
  url
}: {
  browserPageId: string
  partition: string
  url: string
}): void {
  const preparePageAttach =
    typeof window !== 'undefined' ? window.api?.browser?.preparePageAttach : undefined
  if (!preparePageAttach || !partition || !url) {
    return
  }
  const existing = prefetchedAttaches.get(browserPageId)
  if (existing && existing.partition === partition && existing.url === url) {
    return
  }
  if (prefetchedAttaches.size >= MAX_PREFETCHED_ATTACHES) {
    const oldestKey = prefetchedAttaches.keys().next().value
    if (oldestKey !== undefined) {
      prefetchedAttaches.delete(oldestKey)
    }
  }
  const promise = preparePageAttach({ browserPageId, partition, url })
  const entry: PrefetchedBrowserPageAttach = { partition, url, promise }
  prefetchedAttaches.set(browserPageId, entry)
  // Avoid unhandled rejections if the tab closes or changes URL before consuming the prefetch.
  void promise.catch(() => {
    if (prefetchedAttaches.get(browserPageId) === entry) {
      prefetchedAttaches.delete(browserPageId)
    }
  })
}

export function clearPrefetchedBrowserPageAttach(browserPageId: string): void {
  prefetchedAttaches.delete(browserPageId)
}

function takePrefetchedBrowserPageAttach(
  browserPageId: string,
  partition: string,
  url: string
): Promise<string> | null {
  const entry = prefetchedAttaches.get(browserPageId)
  if (!entry) {
    return null
  }
  prefetchedAttaches.delete(browserPageId)
  return entry.partition === partition && entry.url === url ? entry.promise : null
}

/**
 * Attaches a new tab's page once main answers, which it does when the page's profile has started
 * its extensions: until then there is no guest, so nothing can make a request an extension loading
 * would drop, and Stop and Reload have nothing to act on (at most 5 s). An address entered
 * meanwhile is the one the page opens with.
 */
export function startBrowserPageDeferredAttach({
  webview,
  browserTabId,
  initialUrl,
  lastKnownWebviewUrlRef,
  onFailed
}: {
  webview: Electron.WebviewTag
  browserTabId: string
  initialUrl: string
  lastKnownWebviewUrlRef: MutableRefObject<string | null>
  onFailed: () => void
}): void {
  webview.dataset.knotportAttachWaiting = 'true'
  const partition = webview.getAttribute('partition') ?? ''
  const prepare = (url: string, first: boolean): Promise<string> => {
    if (first) {
      const prefetched = takePrefetchedBrowserPageAttach(browserTabId, partition, url)
      if (prefetched) {
        return prefetched
      }
    }
    return window.api.browser.preparePageAttach({
      browserPageId: browserTabId,
      partition,
      url,
      ...(first ? {} : { waited: true })
    })
  }
  // The first answer ends the page's one wait, so a newer address entered meanwhile opens at once.
  const prepareLatest = async (): Promise<string> => {
    let marker = await prepare(initialUrl, true)
    while (webview.dataset.knotportAttachRequestedUrl && webview.isConnected) {
      const requestedUrl = webview.dataset.knotportAttachRequestedUrl
      delete webview.dataset.knotportAttachRequestedUrl
      lastKnownWebviewUrlRef.current = redactKagiSessionToken(requestedUrl)
      marker = await prepare(
        takeKagiPrivateInitialNavigation(browserTabId, requestedUrl, requestedUrl),
        false
      )
    }
    delete webview.dataset.knotportAttachRequestedUrl
    return marker
  }
  void prepareLatest()
    .then((marker) => {
      delete webview.dataset.knotportAttachWaiting
      // Why not the component's ref: a workspace switch remounts this tab onto the same webview.
      if (webview.isConnected) {
        issueBrowserGuestNavigation(webview, () => {
          webview.src = marker
        })
      } else {
        webview.dataset.knotportAttachMarker = marker
      }
    })
    .catch(() => {
      delete webview.dataset.knotportAttachWaiting
      onFailed()
    })
}

/** Still waiting for its profile's extensions: no page to drive or validate yet. */
export function isBrowserPageAttachWaiting(webview: Electron.WebviewTag): boolean {
  return webview.dataset.knotportAttachWaiting !== undefined
}

/** A tab remounted after its wait ended while it was out of the document attaches now. */
export function resumeParkedBrowserPageAttach(webview: Electron.WebviewTag): void {
  const marker = webview.dataset.knotportAttachMarker
  delete webview.dataset.knotportAttachMarker
  if (marker) {
    issueBrowserGuestNavigation(webview, () => {
      webview.src = marker
    })
  }
}

/** Attached while parked: its first load may have finished with no listener bound to see it. */
export function settleParkedBrowserPageAttach(webview: Electron.WebviewTag): void {
  if (!webview.dataset.knotportAttachPending) {
    return
  }
  try {
    if (!webview.isLoading()) {
      delete webview.dataset.knotportAttachPending
    }
  } catch {
    // No guest attached yet.
  }
}
