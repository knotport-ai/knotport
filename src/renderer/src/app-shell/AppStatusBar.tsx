import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { trackSidebarLiveWidth } from '@/components/sidebar/chrome/sidebar-live-width'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectStatusStripShown } from './chrome/status-strip-shown'
import { OverlayBoundary } from './root-surfaces/app-root-surface-boundaries'

const StatusBar = lazyWithRetry(() =>
  import('../components/status-bar/StatusBar').then((module) => ({ default: module.StatusBar }))
)

/**
 * The status strip at the foot of the sidebar. It is part of the sidebar: it stays mounted at the list's full width
 * and the column clips it, so closing the list folds both away together and nothing is laid out again elsewhere.
 */
export function AppStatusBar({
  floatingTerminalOpen
}: {
  floatingTerminalOpen: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const sidebarWidth = useAppStore((s) => s.sidebarWidth)
  const folded = !useAppStore(selectStatusStripShown)
  if (!statusBarVisible) {
    return null
  }
  return (
    <div
      ref={trackSidebarLiveWidth}
      data-status-strip=""
      style={{ width: `var(--workspace-sidebar-live-width, ${sidebarWidth}px)` }}
      inert={folded || undefined}
      aria-hidden={folded || undefined}
    >
      <Suspense
        fallback={
          <div data-knotport-status-bar="" className="mx-2 mb-3 h-10 shrink-0 rounded-xl" />
        }
      >
        <OverlayBoundary
          boundaryId="overlay.status-bar"
          resetKey={activeView}
          title={t('auto.App.2e8ff36f94', 'The status bar hit an error.')}
          description={t('auto.App.8a023cea1f', 'Retry the status bar to remount its controls.')}
        >
          <StatusBar floatingTerminalOpen={floatingTerminalOpen} />
        </OverlayBoundary>
      </Suspense>
    </div>
  )
}
