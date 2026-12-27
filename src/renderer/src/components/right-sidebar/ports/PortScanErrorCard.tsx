import { DuotoneServer } from '@/components/icons/duotone-icons'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'

export function PortScanErrorCard({
  hostLabel,
  reason,
  unsupported = false,
  refreshing,
  onRetry
}: {
  hostLabel: string
  reason: string
  /** True for hosts where port scanning is structurally unavailable (e.g. direct SSH). */
  unsupported?: boolean
  refreshing: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (unsupported) {
    return (
      <div className="px-3 py-2">
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneServer size={22} />}
          title={t(
            'emptyState.rightSidebar.portsScanUnavailable',
            'Port scanning isn’t available on {{host}}',
            { host: hostLabel }
          )}
          description={reason}
        />
      </div>
    )
  }
  const failure = describeLoadFailure(reason, t('emptyState.rightSidebar.portsNoun', 'ports'), t, {
    title: t('emptyState.rightSidebar.portsScanFailed', 'Couldn’t scan ports on {{host}}', {
      host: hostLabel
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
