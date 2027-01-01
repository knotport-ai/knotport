import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function BotGroupTranscriptLoadState({
  error,
  loading,
  onRetry
}: {
  error: unknown
  loading: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (error != null && error !== '') {
    const failure = describeLoadFailure(error, t('emptyState.bots.groupNoun', 'this group'), t, {
      title: t('emptyState.bots.groupLoadFailed', 'Couldn’t load this group'),
      genericDescription: t('emptyState.nothingLost', 'Nothing was lost.')
    })
    return (
      <EmptyState
        size="page"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        secondaryAction={{ retry: true, busy: loading, onClick: onRetry }}
      />
    )
  }
  return (
    <div
      role="status"
      aria-label={t('bots.groups.loadingGroup', 'Loading group…')}
      className="space-y-3 py-6"
    >
      <Skeleton shape="control" className="h-12 w-3/5" />
      <Skeleton shape="control" className="h-12 w-2/3" />
    </div>
  )
}
