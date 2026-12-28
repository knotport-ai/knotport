import { Suspense } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { DelayedPageFallback } from '@/components/ui/DelayedPageFallback'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'

export function LazyPageBoundary({
  activeView,
  children
}: {
  activeView: string
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Suspense fallback={<DelayedPageFallback />}>
      <RecoverableRenderErrorBoundary
        boundaryId={`page.${activeView}`}
        surface="page"
        resetKey={activeView}
        title={t('auto.App.b7a714db1e', 'This page hit an error.')}
        description={t(
          'auto.App.03a14f6b5b',
          'Retry the page or navigate to another Knotport surface.'
        )}
      >
        {children}
      </RecoverableRenderErrorBoundary>
    </Suspense>
  )
}
