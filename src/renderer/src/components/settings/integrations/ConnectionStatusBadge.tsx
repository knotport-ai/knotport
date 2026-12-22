import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { ContextConnectionStatus } from '../../../../../shared/context-adapters/types'

/** A working account says who uses it beside a green dot; any other state says itself. */
export function ConnectionUsageStatus({
  status,
  summary
}: {
  status: ContextConnectionStatus
  summary: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (status === 'needs_reauth' || status === 'disconnected') {
    // The row's Reconnect or Connect says it.
    return null
  }
  if (status !== 'connected' || summary === null) {
    return <ConnectionStatusBadge status={status} />
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
      <span aria-hidden className="size-1.5 rounded-full bg-status-dot-success" />
      <span className="sr-only">
        {t('settings.contextConnectors.status.connected', 'Connected')}
      </span>
      {summary}
    </span>
  )
}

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
