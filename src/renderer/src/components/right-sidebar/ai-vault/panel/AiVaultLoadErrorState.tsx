import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function AiVaultLoadErrorState({
  error,
  hasSessions,
  loading,
  onRetry
}: {
  error: string
  hasSessions: boolean
  loading: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    error,
    t('emptyState.rightSidebar.sessionsNoun', 'sessions'),
    t,
    {
      title: t('emptyState.rightSidebar.sessionsLoadFailed', 'Couldn’t load sessions'),
      genericDescription: t(
        'emptyState.rightSidebar.sessionsLoadFailedDescription',
        'Your saved sessions were not changed.'
      )
    }
  )
  if (hasSessions) {
    return (
      <div className="border-b border-sidebar-border">
        <EmptyState
          size="row"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={{ retry: true, busy: loading, onClick: onRetry }}
        />
      </div>
    )
  }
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
