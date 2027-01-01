import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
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
      <Skeleton shape="control" className="h-9 w-full" />
      <Skeleton shape="control" className="h-9 w-full" />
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
    />
  )
}

/**
 * The Connected filter's label: its count once the bot's sign-ins are read, and until then the word alone,
 * held at the counted label's width so the search field beside it keeps its size.
 */
export function ComposioConnectedLabel({ count }: { count: number | null }): React.JSX.Element {
  const t = useTranslate()
  const counted = t('bots.composio.filterConnected', 'Connected {{count}}', { count: count ?? 0 })
  if (count !== null) {
    return <>{counted}</>
  }
  return (
    <span className="grid justify-items-center">
      <span className="col-start-1 row-start-1">
        {t('bots.composio.filterConnectedUnread', 'Connected')}
      </span>
      <span aria-hidden className="invisible col-start-1 row-start-1">
        {counted}
      </span>
    </span>
  )
}
