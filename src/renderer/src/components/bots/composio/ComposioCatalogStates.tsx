import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function ComposioSignInsErrorRow({
  botName,
  error,
  onRetry
}: {
  botName: string
  error: unknown
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    error,
    t('emptyState.bots.botSignInsNoun', '{{bot}}’s sign-ins', { bot: botName }),
    t,
    {
      title: t('emptyState.bots.botSignInsLoadFailed', 'Couldn’t load {{bot}}’s sign-ins', {
        bot: botName
      })
    }
  )
  return (
    <EmptyState
      size="row"
      kind={failure.kind}
      title={failure.title}
      description={failure.description}
      details={failure.details}
      primaryAction={{ retry: true, onClick: onRetry }}
      className="px-0"
    />
  )
}

export function ComposioAppsLoadingSkeleton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      aria-label={t('bots.composio.loading', 'Reading Composio’s apps…')}
      className="space-y-2 py-2"
    >
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-9 w-full rounded-lg" />
    </div>
  )
}

export function ComposioAppsErrorRow({
  error,
  onRetry
}: {
  error: unknown
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(
    error,
    t('emptyState.bots.composioAppsNoun', 'Composio’s apps'),
    t,
    { title: t('emptyState.bots.composioAppsLoadFailed', 'Couldn’t load Composio’s apps') }
  )
  return (
    <EmptyState
      size="row"
      kind={failure.kind}
      title={failure.title}
      description={failure.description}
      details={failure.details}
      primaryAction={{ retry: true, onClick: onRetry }}
      className="px-0"
    />
  )
}
