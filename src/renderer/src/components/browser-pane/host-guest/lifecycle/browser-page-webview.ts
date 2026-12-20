import '../../../../../../shared/knotport-profiles/constants'
import { KNOTPORT_BROWSER_BLANK_URL } from '../../../../../../shared/browser/browser-blank-page'
import { KNOTPORT_BROWSER_PAGE_GUEST_WEB_PREFERENCES_ATTRIBUTE } from '../../../../../../shared/browser/guest-lifecycle/browser-guest-web-preferences'
import { registerPersistentWebview, webviewRegistry } from '../webview-registry'
import { replacePersistentWebview } from '../browser-webview-disposal'
import { clearBrowserPageFreed, isBrowserPageFreed } from '../retention/browser-freed-pages'
import { handleGuestWindowCloseMessage } from './browser-page-window-close'

const BROWSER_ATTACH_MARKER_PREFIX = 'data:text/html,knotport-browser-attach-'

function clearFreedPageAfterPaint(browserTabId: string): void {
  if (!isBrowserPageFreed(browserTabId)) {
    return
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => clearBrowserPageFreed(browserTabId))
    return
  }
  clearBrowserPageFreed(browserTabId)
}

export function setBrowserPageWebviewInputLock(
  webview: Electron.WebviewTag,
  inputLocked: boolean
): void {
  webview.style.pointerEvents = inputLocked ? 'none' : 'auto'
}

export function ensureBrowserPageWebview({
  browserTabId,
  container,
  inputLocked,
  webviewPartition,
  resolveContainer
}: {
  browserTabId: string
  container: HTMLDivElement
  inputLocked: boolean
  webviewPartition: string
  resolveContainer: () => HTMLDivElement | null
}): { container: HTMLDivElement; created: boolean; webview: Electron.WebviewTag } | null {
  let webview = webviewRegistry.get(browserTabId)
  let created = false
  let activeContainer = container
  const parentDrifted = webview?.parentElement !== container

  // Rebuild after parent drift or partition changes: reparenting can recreate the guest and Electron partitions are immutable. Preserve a replacement viewport during parent repair.
  if (webview && (parentDrifted || webview.getAttribute('partition') !== webviewPartition)) {
    if (parentDrifted) {
      void replacePersistentWebview(browserTabId, { preserveViewport: true })
    } else {
      void replacePersistentWebview(browserTabId)
    }
    webview = undefined
    const refreshedContainer = resolveContainer()
    if (!refreshedContainer) {
      return null
    }
    activeContainer = refreshedContainer
  }
  if (webview) {
    setBrowserPageWebviewInputLock(webview, inputLocked)
    return { container: activeContainer, created, webview }
  }

  webview = document.createElement('webview') as Electron.WebviewTag
  webview.setAttribute('partition', webviewPartition)
  webview.setAttribute('allowpopups', '')
  // Electron spreads webpreferences verbatim; retain camelCase for fullscreen containment and keep the page canvas opaque over Knotport’s themed host.
  webview.setAttribute('webpreferences', KNOTPORT_BROWSER_PAGE_GUEST_WEB_PREFERENCES_ATTRIBUTE)
  webview.style.display = 'flex'
  webview.style.flex = '1'
  webview.style.width = '100%'
  webview.style.height = '100%'
  webview.style.border = 'none'
  setBrowserPageWebviewInputLock(webview, inputLocked)
  webview.style.background = 'var(--background)'
  const guest = webview
  if (isBrowserPageFreed(browserTabId)) {
    guest.style.visibility = 'hidden'
  }
  // A committed synthetic blank document belongs to New Tab, including while its first URL waits.
  guest.addEventListener('load-commit', (event) => {
    if (event.isMainFrame) {
      const hiddenDocument =
        event.url === 'about:blank' ||
        event.url === KNOTPORT_BROWSER_BLANK_URL ||
        event.url.startsWith(BROWSER_ATTACH_MARKER_PREFIX)
      guest.style.visibility = hiddenDocument ? 'hidden' : 'visible'
      if (!hiddenDocument) {
        clearFreedPageAfterPaint(browserTabId)
      }
    }
  })
  guest.addEventListener('did-fail-load', (event) => {
    if (event.isMainFrame && event.errorCode !== -3) {
      clearBrowserPageFreed(browserTabId)
    }
  })
  guest.addEventListener('render-process-gone', () => {
    guest.style.visibility = 'hidden'
  })
  guest.addEventListener('ipc-message', (event) => {
    handleGuestWindowCloseMessage(browserTabId, guest, event)
  })
  registerPersistentWebview(browserTabId, webview)
  activeContainer.appendChild(webview)
  created = true

  return { container: activeContainer, created, webview }
}
