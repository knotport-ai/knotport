import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'

/** The other repositories before their first status read lands: loading bars, or the refused read. */
export function TaskFolderReposUnread({
  failed,
  onRetry
}: {
  failed: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (failed) {
    return (
      <div className="px-3 py-2.5">
        <EmptyState
          size="row"
          kind="failed"
          title={t('emptyState.rightSidebar.workspaceReadFailed', 'Couldn’t read this workspace')}
          primaryAction={{ retry: true, onClick: onRetry }}
        />
      </div>
    )
  }
  return (
    <div
      role="status"
      aria-label={t('emptyState.rightSidebar.loadingFiles', 'Loading files')}
      className="space-y-2 px-3 py-2.5"
    >
      <Skeleton shape="control" className="h-9 w-full" />
      <Skeleton shape="control" className="h-9 w-full" />
    </div>
  )
}
