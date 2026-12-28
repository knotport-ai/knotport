import { DuotoneServer } from '@/components/icons/duotone-icons'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type { WorkspacePortScanUnsupportedCode } from '../../../../../shared/workspace/ports/workspace-ports'

function unsupportedGuidanceForCode(code: WorkspacePortScanUnsupportedCode, t: Translate): string {
  switch (code) {
    case 'ssh-direct-host':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedSsh',
        'Port detection isn’t available for direct SSH hosts yet. Move this project to a Knotport server on this host to see its ports.'
      )
    case 'server-update-required':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedServerUpdate',
        'Update Knotport on this server to check SSH host ports.'
      )
    case 'runtime-unsupported':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedRuntime',
        'This Knotport runtime doesn’t support port scanning yet.'
      )
  }
}

export function PortScanErrorCard({
  hostLabel,
  reason,
  unsupportedCode,
  refreshing,
  onRetry
}: {
  hostLabel: string
  reason: string
  /** Structured unsupported code carried by the scan result; never inferred from host kind or message text. */
  unsupportedCode?: WorkspacePortScanUnsupportedCode
  refreshing: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (unsupportedCode) {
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
          description={unsupportedGuidanceForCode(unsupportedCode, t)}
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
