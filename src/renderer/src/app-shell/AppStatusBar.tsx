import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectStatusBarDocked } from './chrome/status-bar-dock'
import { OverlayBoundary } from './root-surfaces/app-root-surface-boundaries'

const StatusBar = lazyWithRetry(() =>
  import('../components/status-bar/StatusBar').then((module) => ({ default: module.StatusBar }))
)

/**
 * The status bar in one of its two homes: `docked` is the strip at the foot of the sidebar, the other the full-width
 * row under the cards for when the list is not on screen. Both are mounted by their hosts; only the current one renders.
 */
export function AppStatusBar({
  floatingTerminalOpen,
  docked = false
}: {
  floatingTerminalOpen: boolean
  docked?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const shown = useAppStore((s) => s.statusBarVisible && selectStatusBarDocked(s) === docked)
  if (!shown) {
    return null
  }
  return (
    <Suspense
      fallback={
        <div
          data-knotport-status-bar=""
          data-docked={docked ? '' : undefined}
          className={docked ? 'mx-2 mb-2 h-10 shrink-0 rounded-xl' : 'h-6 min-h-[24px] shrink-0'}
        />
      }
    >
      <OverlayBoundary
        boundaryId="overlay.status-bar"
        resetKey={activeView}
        title={t('auto.App.2e8ff36f94', 'The status bar hit an error.')}
        description={t('auto.App.8a023cea1f', 'Retry the status bar to remount its controls.')}
      >
        <StatusBar floatingTerminalOpen={floatingTerminalOpen} docked={docked} />
      </OverlayBoundary>
    </Suspense>
  )
}
