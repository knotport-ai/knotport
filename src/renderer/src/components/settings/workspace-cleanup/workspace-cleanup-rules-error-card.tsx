import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function WorkspaceCleanupRulesErrorCard({
  message,
  onRetry
}: {
  message: string
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    message,
    t('emptyState.settings.cleanupRulesNoun', 'cleanup rules'),
    t,
    { title: t('emptyState.settings.cleanupRulesLoadFailed', 'Couldn’t load cleanup rules') }
  )
  return (
    <EmptyState
      size="card"
      kind={failure.kind}
      title={failure.title}
      description={failure.description}
      details={failure.details}
      primaryAction={{ retry: true, onClick: onRetry }}
    />
  )
}
