import React, { useRef } from 'react'
import { Check, ChevronRight, LoaderCircle, Plug, RefreshCw, Unlink, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ContextConnectionStatus,
  ContextConnectionSummary,
  ContextConnectorId,
  WriteApprovalRequest
} from '../../../../../shared/context-adapters/types'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'
import { StatusBadge } from '@/components/ui/status-badge'

type RegisteredConnectorMeta = {
  id: ContextConnectorId
  displayName: string
  anchorId: string
  subtitleKey: string
  subtitleFallback: string
}

const REGISTERED_CONNECTORS: readonly RegisteredConnectorMeta[] = [
  {
    id: 'gmail',
    displayName: 'Google',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.google,
    subtitleKey: 'settings.contextConnectors.hints.google',
    subtitleFallback: 'Gmail, Calendar, and Drive'
  },
  {
    id: 'github',
    displayName: 'GitHub',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.github,
    subtitleKey: 'settings.contextConnectors.hints.github',
    subtitleFallback: 'Pull requests, issues, and repository context'
  },
  {
    id: 'linear',
    displayName: 'Linear',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.linear,
    subtitleKey: 'settings.contextConnectors.hints.linear',
    subtitleFallback: 'Issues, projects, and workspace context'
  },
  {
    id: 'slack',
    displayName: 'Slack',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.slack,
    subtitleKey: 'settings.contextConnectors.hints.slack',
    subtitleFallback: 'Channels, threads, and direct messages'
  },
  {
    id: 'timneh',
    displayName: 'Timneh',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.timneh,
    subtitleKey: 'settings.contextConnectors.hints.timneh',
    subtitleFallback: 'Personal local memory node'
  }
]

function ConnectionStatusBadge({ status }: { status: ContextConnectionStatus }): React.JSX.Element {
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

function formatSyncTimestamp(
  timestamp: number | undefined,
  t: ReturnType<typeof useTranslate>
): string {
  if (!timestamp) {
    return t('settings.contextConnectors.neverSynced', 'Not synced yet')
  }
  const diffMs = Math.max(0, Date.now() - timestamp)
  const diffMin = Math.floor(diffMs / 60_000)
  if (diffMin < 1) {
    return t('settings.contextConnectors.syncedJustNow', 'Synced just now')
  }
  if (diffMin < 60) {
    return t('settings.contextConnectors.syncedMinutesAgo', 'Synced {{count}}m ago', {
      count: diffMin
    })
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return t('settings.contextConnectors.syncedHoursAgo', 'Synced {{count}}h ago', {
      count: diffHours
    })
  }
  const formatted = new Date(timestamp).toLocaleDateString(getIntlLocale(), {
    month: 'short',
    day: 'numeric'
  })
  return t('settings.contextConnectors.syncedOnDate', 'Synced {{date}}', { date: formatted })
}

export function connectorDisplayName(connectorId: ContextConnectorId): string {
  const found = REGISTERED_CONNECTORS.find((entry) => entry.id === connectorId)
  return found ? found.displayName : String(connectorId)
}

type ConnectorRowEntry =
  | {
      kind: 'connected'
      connection: ContextConnectionSummary
      anchorId?: string
      showDetails: boolean
    }
  | { kind: 'unconnected'; meta: RegisteredConnectorMeta; anchorId: string; showDetails: boolean }

function buildConnectorRows(connections: readonly ContextConnectionSummary[]): ConnectorRowEntry[] {
  const rows: ConnectorRowEntry[] = []
  const seen = new Set<string>()

  for (const meta of REGISTERED_CONNECTORS) {
    const matching = connections.filter((conn) => conn.connectorId === meta.id)
    if (matching.length > 0) {
      matching.forEach((connection, index) => {
        rows.push({
          kind: 'connected',
          connection,
          anchorId: index === 0 ? meta.anchorId : undefined,
          showDetails: index === matching.length - 1
        })
      })
    } else {
      rows.push({ kind: 'unconnected', meta, anchorId: meta.anchorId, showDetails: true })
    }
    seen.add(String(meta.id))
  }

  for (const connection of connections) {
    if (!seen.has(String(connection.connectorId))) {
      rows.push({ kind: 'connected', connection, showDetails: true })
    }
  }
  return rows
}

export type UnifiedContextConnectorsViewProps = {
  connections: readonly ContextConnectionSummary[]
  pendingApprovals: readonly WriteApprovalRequest[]
  connectingConnectorId?: ContextConnectorId | null
  syncingKey?: string | null
  disconnectingKey?: string | null
  resolvingApprovalId?: string | null
  /** Optional integrated sub-rows (e.g. GitHub gh CLI status, Linear task-provider controls). */
  connectorDetails?: Partial<Record<ContextConnectorId, React.ReactNode>>
  onConnect?: (connectorId: ContextConnectorId) => void
  onSync?: (connectorId: ContextConnectorId, accountId: string) => void
  onDisconnect?: (connectorId: ContextConnectorId, accountId: string) => void
  onApproveWrite?: (requestId: string) => void
  onRejectWrite?: (requestId: string) => void
}

export function UnifiedContextConnectorsView({
  connections,
  pendingApprovals,
  connectingConnectorId = null,
  syncingKey = null,
  disconnectingKey = null,
  resolvingApprovalId = null,
  connectorDetails,
  onConnect,
  onSync,
  onDisconnect,
  onApproveWrite,
  onRejectWrite
}: UnifiedContextConnectorsViewProps): React.JSX.Element {
  const t = useTranslate()
  const rows = buildConnectorRows(connections)
  // Jump to the existing account controls without reordering the providers or remounting an editor.
  const targets = useRef(new Map<ContextConnectionSummary, HTMLDivElement>())
  const issues = connections.filter(
    (connection) => connection.status === 'needs_reauth' || connection.status === 'error'
  )

  const headerAction =
    pendingApprovals.length > 0 ? (
      <StatusBadge tone="warning">
        {pendingApprovals.length === 1
          ? t('settings.contextConnectors.pendingApprovalsBadge', '{{count}} pending approval', {
              count: pendingApprovals.length
            })
          : t(
              'settings.contextConnectors.pendingApprovalsBadgePlural',
              '{{count}} pending approvals',
              { count: pendingApprovals.length }
            )}
      </StatusBadge>
    ) : undefined

  return (
    <div className="space-y-7">
      {issues.length ? (
        <SettingsGroup openList title={t('bots.connectors.attention', 'Needs attention')}>
          {issues.map((connection) => (
            <button
              key={JSON.stringify([connection.connectorId, connection.accountId])}
              type="button"
              data-settings-row=""
              className="flex w-full flex-wrap items-center gap-3 py-2.5 text-left text-sm font-medium hover:text-theme-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => {
                const target = targets.current.get(connection)
                target?.scrollIntoView({ block: 'center' })
                target
                  ?.querySelector<HTMLButtonElement>('button:not([disabled])')
                  ?.focus({ preventScroll: true })
              }}
            >
              <IntegrationIconBadge bare id={connection.connectorId} />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {connection.displayName} · {connection.accountLabel}
              </span>
              <ConnectionStatusBadge status={connection.status} />
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </button>
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup
        openList
        id={INTEGRATION_SETTING_TARGET_IDS.contextConnectors}
        title={t('settings.contextConnectors.connectedAppsTitle', 'Connected apps')}
        description={t(
          'settings.contextConnectors.description',
          'Connect external tools once for this profile. Indexed items stay local in encrypted storage.'
        )}
        action={headerAction}
      >
        {rows.map((entry) => {
          if (entry.kind === 'unconnected') {
            const isConnecting = connectingConnectorId === entry.meta.id
            const extraDetails = entry.showDetails ? connectorDetails?.[entry.meta.id] : null
            return (
              <div
                key={`unconnected:${String(entry.meta.id)}`}
                id={entry.anchorId}
                data-settings-row=""
                className="scroll-mt-6 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                    <IntegrationIconBadge bare id={entry.meta.id} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate text-sm font-medium text-foreground">
                          {entry.meta.displayName}
                        </span>
                        <ConnectionStatusBadge status="disconnected" />
                      </div>
                      <div className="mt-0.5 wrap-anywhere text-settings-detail text-muted-foreground">
                        {t(entry.meta.subtitleKey, entry.meta.subtitleFallback)}
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={isConnecting}
                    onClick={() => onConnect?.(entry.meta.id)}
                  >
                    {isConnecting ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <Plug className="size-3" />
                    )}
                    {isConnecting
                      ? t('settings.contextConnectors.connecting', 'Connecting…')
                      : t('settings.contextConnectors.connect', 'Connect')}
                  </Button>
                </div>
                {extraDetails}
              </div>
            )
          }

          const { connection } = entry
          const rowKey = `${String(connection.connectorId)}:${connection.accountId}`
          const isSyncing = syncingKey === rowKey || connection.status === 'syncing'
          const isDisconnecting = disconnectingKey === rowKey
          const indexedCount = connection.indexedItemCount ?? 0
          const extraDetails = entry.showDetails ? connectorDetails?.[connection.connectorId] : null

          return (
            <div
              key={rowKey}
              ref={(node) => {
                if (node) {
                  targets.current.set(connection, node)
                } else {
                  targets.current.delete(connection)
                }
              }}
              id={entry.anchorId}
              data-settings-row=""
              className="scroll-mt-6 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                  <IntegrationIconBadge bare id={connection.connectorId} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate text-sm font-medium text-foreground">
                        {connection.displayName}
                      </span>
                      <ConnectionStatusBadge status={isSyncing ? 'syncing' : connection.status} />
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span className="truncate">{connection.accountLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t('settings.contextConnectors.indexedCount', '{{count}} items indexed', {
                          count: indexedCount
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatSyncTimestamp(connection.lastSyncedAt, t)}</span>
                    </div>
                    {connection.lastError ? (
                      <div className="mt-0.5 wrap-anywhere text-settings-detail text-destructive">
                        {connection.lastError}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {connection.status === 'needs_reauth' && onConnect ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={
                        isSyncing ||
                        isDisconnecting ||
                        connectingConnectorId === connection.connectorId
                      }
                      onClick={() => onConnect(connection.connectorId)}
                    >
                      {t('bots.google.reconnect', 'Reconnect')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={isSyncing || isDisconnecting}
                    onClick={() => onSync?.(connection.connectorId, connection.accountId)}
                  >
                    {isSyncing ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                    {t('settings.contextConnectors.syncNow', 'Sync now')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost-muted-destructive"
                    size="xs"
                    disabled={isSyncing || isDisconnecting}
                    onClick={() => onDisconnect?.(connection.connectorId, connection.accountId)}
                  >
                    <Unlink className="size-3" />
                    {t('settings.contextConnectors.disconnect', 'Disconnect')}
                  </Button>
                </div>
              </div>
              {extraDetails}
            </div>
          )
        })}
      </SettingsGroup>

      {pendingApprovals.length > 0 ? (
        <SettingsGroup
          openList
          title={t('settings.contextConnectors.pendingApprovalsTitle', 'Pending write approvals')}
          description={t(
            'settings.contextConnectors.pendingApprovalsDescription',
            'Review queued bot write actions before they execute against connected tools.'
          )}
        >
          {pendingApprovals.map((request) => {
            const isBusy = resolvingApprovalId === request.id
            return (
              <div
                key={request.id}
                data-settings-row=""
                className="flex flex-wrap items-start justify-between gap-3 py-3"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <div className="mt-0.5">
                    <IntegrationIconBadge bare id={request.connectorId} size="sm" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-foreground">
                        {connectorDisplayName(request.connectorId)}
                      </span>
                      <StatusBadge variant="tag">{request.action}</StatusBadge>
                      <span className="text-xs text-muted-foreground">
                        {t('settings.contextConnectors.approvalBotLabel', 'Bot {{botId}}', {
                          botId: request.botId
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-foreground/90">{request.summary}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    disabled={isBusy}
                    onClick={() => onApproveWrite?.(request.id)}
                  >
                    {isBusy ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <Check className="size-3" />
                    )}
                    {t('settings.contextConnectors.approve', 'Approve')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={isBusy}
                    onClick={() => onRejectWrite?.(request.id)}
                  >
                    <X className="size-3" />
                    {t('settings.contextConnectors.reject', 'Reject')}
                  </Button>
                </div>
              </div>
            )
          })}
        </SettingsGroup>
      ) : null}

      <p className="text-settings-detail leading-5 text-muted-foreground">
        {t(
          'settings.contextConnectors.perBotCrossLinkNote',
          'Individual bot access levels (Off, Read, Ask on write, Auto write) are configured per bot in the bot right panel.'
        )}
      </p>
    </div>
  )
}
