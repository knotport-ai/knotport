// Saved passwords while they are read: bars until the first answer, a failed row if that read is
// refused, and one line when a later read is refused while the last answer stays listed.
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Skeleton } from '@/components/ui/skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'

export function BrowserPasswordsReadState({
  loaded,
  loadError,
  unavailable,
  busy,
  onRetry
}: {
  /** A read has answered at least once. */
  loaded: boolean
  loadError: unknown
  /** The saved-password service is off here, which says so itself. */
  unavailable: boolean
  busy: boolean
  onRetry: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (loaded) {
    return (
      <NoticeSlot open={Boolean(loadError)}>
        {loadError ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t(
              'emptyState.settings.savedPasswordsRefreshFailed',
              'Couldn’t refresh saved passwords. Showing the last read.'
            )}
          </p>
        ) : null}
      </NoticeSlot>
    )
  }
  if (loadError) {
    const failure = describeLoadFailure(
      loadError,
      t('emptyState.settings.savedPasswordsNoun', 'saved passwords'),
      t,
      { title: t('emptyState.settings.savedPasswordsLoadFailed', 'Couldn’t load saved passwords') }
    )
    return (
      <EmptyState
        size="row"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{ retry: true, busy, onClick: onRetry }}
      />
    )
  }
  if (unavailable) {
    return null
  }
  return (
    <div
      role="status"
      aria-label={t('emptyState.settings.loadingSavedPasswords', 'Loading saved passwords')}
      className="space-y-2 py-1"
    >
      <Skeleton shape="control" className="h-10 w-full" />
      <Skeleton shape="control" className="h-10 w-full" />
    </div>
  )
}
