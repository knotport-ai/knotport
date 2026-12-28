import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

/** The failed state above the accounts when this host's first read failed and nothing is remembered. */
export function AccountsRosterFailure({
  error,
  busy,
  onRetry
}: {
  error: unknown
  busy: boolean
  onRetry: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!error) {
    return null
  }
  const failure = describeLoadFailure(error, t('emptyState.settings.accountsNoun', 'accounts'), t, {
    title: t('emptyState.settings.accountsLoadFailed', 'Couldn’t load accounts')
  })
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
