import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'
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
  // Each state's badge is laid out, so the text beside it wraps the same whichever one shows.
  return (
    <SwapLabel
      active={status}
      align="end"
      className="shrink-0"
      options={{
        connected: (
          <StatusBadge tone="success">
            {t('settings.contextConnectors.status.connected', 'Connected')}
          </StatusBadge>
        ),
        disconnected: (
          <StatusBadge>
            {t('settings.contextConnectors.status.disconnected', 'Disconnected')}
          </StatusBadge>
        ),
        needs_reauth: (
          <StatusBadge tone="error">
            {t('settings.contextConnectors.status.needsReauth', 'Needs reconnect')}
          </StatusBadge>
        ),
        syncing: (
          <StatusBadge busy={status === 'syncing'}>
            {t('settings.contextConnectors.status.syncing', 'Syncing')}
          </StatusBadge>
        ),
        error: (
          <StatusBadge tone="error">
            {t('settings.contextConnectors.status.error', 'Sync error')}
          </StatusBadge>
        )
      }}
    />
  )
}
