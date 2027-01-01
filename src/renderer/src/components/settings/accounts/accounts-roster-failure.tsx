import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'

/**
 * Stands where a provider's accounts would be when this host answered without them and none are
 * remembered. Only one list carries the Try again, which reads every list again, and only that one
 * is announced: the other says the same words where it stands. It drops the row's usual least height,
 * since it covers a place already held for it: a one-line sentence in some languages is a little
 * shorter than that height, and the row would otherwise push the page down by that much.
 */
export function AccountsRosterFailure({
  retry
}: {
  retry: { busy: boolean; onClick: () => void } | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <EmptyState
      size="row"
      kind="failed"
      title={t('emptyState.settings.accountsLoadFailed', 'Couldn’t load accounts')}
      announce={retry !== null}
      className="min-h-0"
      primaryAction={retry ? { retry: true, busy: retry.busy, onClick: retry.onClick } : undefined}
    />
  )
}
