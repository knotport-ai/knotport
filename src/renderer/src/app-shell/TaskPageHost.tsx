import { Suspense, useEffect } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { TaskBoardLoadingFallback } from '@/components/task-page/board/TaskBoardLoadingFallback'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { useTranslate } from '@/i18n/use-translate'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import { markTasksOpenChunkLoaded } from '../components/task-page/task-page-open-trace'

const TaskPage = lazy(() => import('../components/task-page/TaskPage'))

export function TaskPageHost({ isActive }: { isActive: boolean }): React.JSX.Element | null {
  const t = useTranslate()
  const hasOpened = useLatchedOpen(isActive)

  useEffect(() => {
    if (hasOpened) {
      markTasksOpenChunkLoaded({ prefetched: true })
    }
  }, [hasOpened])

  if (!hasOpened) {
    return null
  }
  return (
    <div
      data-task-page-host=""
      className={isActive ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
      aria-hidden={!isActive || undefined}
    >
      <Suspense fallback={<TaskBoardLoadingFallback />}>
        <RecoverableRenderErrorBoundary
          boundaryId="page.tasks"
          surface="page"
          resetKey="tasks"
          title={t('auto.App.b7a714db1e', 'This page hit an error.')}
          description={t(
            'auto.App.03a14f6b5b',
            'Retry the page or navigate to another Knotport surface.'
          )}
        >
          <TaskPage isActive={isActive} />
        </RecoverableRenderErrorBoundary>
      </Suspense>
    </div>
  )
}
