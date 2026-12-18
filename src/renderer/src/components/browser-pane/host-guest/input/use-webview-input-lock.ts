import { registerBrowserClientPagePositionSync } from '../viewport/browser-client-page-position-driver'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { useEffect, type MutableRefObject } from 'react'
import {
  isWebviewDragPassthroughActive,
  registerWebviewDragPassthroughSurface
} from '../drag/webview-drag-passthrough'

/**
 * Keeps the page's own hit testing off while input is locked.
 * Why: Electron webviews keep receiving native input under a React overlay unless their own hit testing is disabled.
 */
export function useWebviewInputLock(
  webviewRef: MutableRefObject<Electron.WebviewTag | null>,
  inputLocked: boolean
): void {
  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) {
      return
    }
    // While a drag holds passthrough, the page stays un-hittable whatever the lock says; release re-applies it.
    const applyLock = (): void => {
      const covered =
        document.querySelector('[data-browser-peek]') && !webview.closest('[data-browser-peek]')
      const events =
        inputLocked ||
        covered ||
        isWebviewDragPassthroughActive() ||
        hasVisibleOverlay({ ignoreContaining: webview })
          ? 'none'
          : 'auto'
      if (webview.style.pointerEvents !== events) {
        webview.style.pointerEvents = events
      }
    }
    applyLock()
    // A drag that started before the lock changed restores the old value on release; re-apply the current lock.
    const releaseSync = registerBrowserClientPagePositionSync(applyLock)
    const releaseDrag = registerWebviewDragPassthroughSurface((passthrough) => {
      if (!passthrough) {
        applyLock()
      }
    })
    return () => {
      releaseSync()
      releaseDrag()
    }
  }, [inputLocked, webviewRef])
}
