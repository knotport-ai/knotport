import { useAppStore } from '../../../../store/index'
import { hasActiveBrowserPageDownload } from '../../navigate/browser-page-download-activity'
import { browserPageNeedsPaintRetention } from './browser-page-paint-retention-terms'
import { isBrowserPagePinned } from './browser-page-pinned'
import { browserGuestActivity } from '../browser-guest-activity'
import { isBrowserPageRendererRecoveryPending } from '../webview-registry'

export function browserPageVetoesGuestEviction(pageId: string): boolean {
  const protection = browserGuestActivity.get(pageId)?.protection
  const state = useAppStore.getState()
  return (
    (protection !== undefined && protection !== 'discardable') ||
    isBrowserPagePinned(pageId, state) ||
    isBrowserPageRendererRecoveryPending(pageId) ||
    browserPageNeedsPaintRetention(pageId) ||
    hasActiveBrowserPageDownload(pageId) ||
    Boolean(state.browserAudiblePageIds[pageId])
  )
}
