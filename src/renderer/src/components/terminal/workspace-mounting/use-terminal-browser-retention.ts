import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { onBrowserGuestPaintRetentionChange } from '../../browser-pane/host-guest/retention/browser-page-paint-retention-terms'
import { browserPageVetoesGuestEviction } from '../../browser-pane/host-guest/retention/browser-guest-eviction-veto'
import { isBrowserPagePinned } from '../../browser-pane/host-guest/retention/browser-page-pinned'
import { installBrowserPageDownloadActivityTracking } from '../../browser-pane/navigate/browser-page-download-activity'
import {
  touchBrowserGuestActivity,
  invalidateBrowserGuestActivity,
  setBrowserGuestPinnedResolver,
  syncBrowserGuestPinnedStates,
  updateBrowserGuestProtection
} from '../../browser-pane/host-guest/browser-guest-activity'
import { installBrowserGuestPageRetention } from '../../browser-pane/host-guest/browser-guest-page-retention'
import { discardPersistentWebview } from '../../browser-pane/host-guest/webview-registry'
import { freeBrowserClientPage } from '../../browser-pane/host-guest/client-pages/browser-client-page-renderer-installation'

export function useTerminalBrowserRetention(): void {
  useEffect(() => {
    const removeDownloadTracking = installBrowserPageDownloadActivityTracking(
      invalidateBrowserGuestActivity
    )
    const removePaintTracking = onBrowserGuestPaintRetentionChange(touchBrowserGuestActivity)
    const removeProtectionTracking = window.api.browser.onGuestDiscardProtectionChanged(
      updateBrowserGuestProtection
    )
    const removeAudioTracking = window.api.browser.onAudioStateChanged(({ browserPageId }) =>
      invalidateBrowserGuestActivity(browserPageId)
    )
    const removePinnedResolver = setBrowserGuestPinnedResolver(isBrowserPagePinned)
    syncBrowserGuestPinnedStates()
    const removePinnedTracking = useAppStore.subscribe((next, prev) => {
      if (
        next.unifiedTabsByWorktree !== prev.unifiedTabsByWorktree ||
        next.browserPagesByWorkspace !== prev.browserPagesByWorkspace
      ) {
        syncBrowserGuestPinnedStates()
      }
    })
    return () => {
      removeDownloadTracking()
      removePaintTracking()
      removeProtectionTracking()
      removeAudioTracking()
      removePinnedTracking()
      removePinnedResolver()
    }
  }, [])

  useEffect(() => {
    return installBrowserGuestPageRetention({
      isBlocked: browserPageVetoesGuestEviction,
      discard: async (pageId, webview, webContentsId, policyToken) =>
        (await discardPersistentWebview(pageId, webview, webContentsId, policyToken)) ||
        freeBrowserClientPage(pageId, webview, webContentsId, policyToken)
    })
  }, [])
}
