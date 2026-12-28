import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

/** The agy accounts' failed state when nothing of them could be read. */
export function AntigravityAccountsLoadFailed({
  message,
  busy,
  onRetry
}: {
  message: string
  busy: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    message,
    t('emptyState.settings.agyAccountsNoun', 'agy accounts'),
    t,
    { title: t('emptyState.settings.agyAccountsLoadFailed', 'Couldn’t load agy accounts') }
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
