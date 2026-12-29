import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'

/** The agy accounts' failed state when nothing of them could be read; the reason goes to the log. */
export function AntigravityAccountsLoadFailed({
  busy,
  onRetry
}: {
  busy: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <EmptyState
      size="row"
      kind="failed"
      title={t('emptyState.settings.agyAccountsLoadFailed', 'Couldn’t load agy accounts')}
      primaryAction={{ retry: true, busy, onClick: onRetry }}
    />
  )
}
