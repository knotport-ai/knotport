import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function PortScanErrorCard({
  hostLabel,
  reason,
  refreshing,
  onRetry
}: {
  hostLabel: string
  reason: string
  refreshing: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = describeLoadFailure(reason, t('emptyState.rightSidebar.portsNoun', 'ports'), t, {
    title: t('emptyState.rightSidebar.portsScanFailed', 'Couldn’t scan ports on {{value0}}', {
      value0: hostLabel
    }),
    preserveTitle: true
  })
  return (
    <div className="px-3 py-2">
      <EmptyState
        size="card"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{ retry: true, busy: refreshing, onClick: onRetry }}
      />
    </div>
  )
}
