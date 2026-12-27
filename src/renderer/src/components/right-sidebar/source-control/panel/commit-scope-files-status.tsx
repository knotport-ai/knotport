import type React from 'react'
import { useRef } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import type { SourceControlCommitScopeFiles } from './change-scope'

export function CommitScopeFilesStatus({
  files,
  onRetry
}: {
  files: SourceControlCommitScopeFiles | null
  onRetry: (button: HTMLButtonElement) => void
}): React.JSX.Element {
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement | null>(null)
  if (!files || files.status === 'loading') {
    return (
      <div
        role="status"
        aria-label={t(
          'auto.components.right.sidebar.SourceControl.scopeLoadingFiles',
          'Loading files…'
        )}
        className="px-4 py-1.5"
      >
        <Skeleton className="h-4 w-40 rounded" />
      </div>
    )
  }
  if (files.status === 'error' || files.status === 'retrying') {
    const retrying = files.status === 'retrying'
    const failure = describeLoadFailure(
      files.status === 'error' ? files.error : null,
      t('emptyState.rightSidebar.filesNoun', 'files'),
      t,
      { title: t('emptyState.rightSidebar.filesLoadFailed', 'Couldn’t load files') }
    )
    return (
      <div ref={containerRef}>
        <EmptyState
          size="row"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={{
            retry: true,
            busy: retrying,
            onClick: () => {
              if (!retrying) {
                const button = containerRef.current?.querySelector('button')
                if (button instanceof HTMLButtonElement) {
                  onRetry(button)
                }
              }
            }
          }}
        />
      </div>
    )
  }
  return (
    <div className="px-4 py-2 text-xs text-muted-foreground">
      {t(
        'auto.components.right.sidebar.GitHistoryCommitFiles.b2c3d4e5f6',
        'No file changes in this commit'
      )}
    </div>
  )
}
