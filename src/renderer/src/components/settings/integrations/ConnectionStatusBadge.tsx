import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { ContextConnectionStatus } from '../../../../../shared/context-adapters/types'

export function ConnectionStatusBadge({
  status
}: {
  status: ContextConnectionStatus
}): React.JSX.Element {
  const t = useTranslate()
  const labels: Record<ContextConnectionStatus, string> = {
    connected: t('settings.contextConnectors.status.connected', 'Connected'),
    disconnected: t('settings.contextConnectors.status.disconnected', 'Disconnected'),
    needs_reauth: t('settings.contextConnectors.status.needsReauth', 'Needs reconnect'),
    syncing: t('settings.contextConnectors.status.syncing', 'Syncing'),
    error: t('settings.contextConnectors.status.error', 'Sync error')
  }
  const tone =
    status === 'connected'
      ? 'success'
      : status === 'needs_reauth' || status === 'error'
        ? 'error'
        : 'neutral'
  return (
    <StatusBadge tone={tone} busy={status === 'syncing'}>
      {labels[status]}
    </StatusBadge>
  )
}
