import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function ComputerUseLoadErrorCard({
  error,
  loading,
  onRetry
}: {
  error: unknown
  loading: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    error,
    t('emptyState.settings.computerUsePermissionsNoun', 'Computer Use permissions'),
    t,
    {
      title: t(
        'emptyState.settings.computerUsePermissionsLoadFailed',
        'Couldn’t load Computer Use permissions'
      )
    }
  )
  return (
    <EmptyState
      size="card"
      kind={failure.kind}
      title={failure.title}
      description={failure.description}
      details={failure.details}
      primaryAction={{ retry: true, busy: loading, onClick: onRetry }}
    />
  )
}
