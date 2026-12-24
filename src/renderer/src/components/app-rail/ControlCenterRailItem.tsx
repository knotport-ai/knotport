import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { OverlayBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { ControlCenterButton } from '@/components/status-bar/control-center/ControlCenterButton'
import { useTranslate } from '@/i18n/use-translate'

const ControlCenter = lazyWithRetry(() =>
  import('@/components/status-bar/control-center/ControlCenter').then((module) => ({
    default: module.ControlCenter
  }))
)

/** The control center above the account button. Its panels load after the rail has painted. */
export function ControlCenterRailItem({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <Suspense fallback={<ControlCenterButton tabStop={tabStop} />}>
      <OverlayBoundary
        boundaryId="overlay.control-center"
        resetKey=""
        title={t('controlCenter.error', 'The control center hit an error.')}
        description={t('controlCenter.errorDescription', 'Retry to load it again.')}
      >
        <ControlCenter tabStop={tabStop} />
      </OverlayBoundary>
    </Suspense>
  )
}
